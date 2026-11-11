#!/usr/bin/env python3
"""C 端对话场景驱动器（真实 AI + 隔离库）。

用途：用真实自然语言跑多轮对话，逐轮记录
  用户输入 → AI 回复 → 选型五步状态 → 缺失字段 → 是否还能往下走。

不做断言，只如实记录系统行为；判定（能不能走到推荐）由报告层给结论。

用法：
  python scripts/dialog-scenarios.py --base http://127.0.0.1:3000 --phone 13800000001 --password Test123456
  python scripts/dialog-scenarios.py --only normal
"""
from __future__ import annotations

import argparse
import json
import pathlib
import re
import subprocess
import sys
import time

TMP = pathlib.Path(__file__).resolve().parents[2] / ".tmp"


def curl(args: list[str], timeout: int = 240) -> str:
    result = subprocess.run(
        ["curl", "-s", "--noproxy", "*"] + args,
        capture_output=True,
        text=True,
        encoding="utf-8",
        timeout=timeout,
    )
    return result.stdout


def api(base: str, method: str, path: str, token: str | None = None, body: dict | None = None) -> dict:
    args = ["-X", method, f"{base}{path}", "-H", "Content-Type: application/json"]
    if token:
        args += ["-H", f"Authorization: Bearer {token}"]
    if body is not None:
        args += ["-d", json.dumps(body, ensure_ascii=False)]
    raw = curl(args)
    try:
        return json.loads(raw)
    except json.JSONDecodeError:
        return {"success": False, "raw": raw[:400]}


def send_message(base: str, token: str, conversation_id: str, content: str) -> dict:
    """发一条消息，抓 SSE，返回 {reply, state, events, usage}"""
    args = [
        "-s", "-N", "--noproxy", "*", "-X", "POST",
        f"{base}/api/v1/ai/conversations/{conversation_id}/messages",
        "-H", "Content-Type: application/json",
        "-H", f"Authorization: Bearer {token}",
        "-H", "Accept: text/event-stream",
        "-d", json.dumps({"content": content}, ensure_ascii=False),
    ]
    raw = curl(args, timeout=300)
    if not raw.startswith("event:"):
        # 非 SSE：通常是业务错误直接返回 JSON
        try:
            payload = json.loads(raw)
        except json.JSONDecodeError:
            payload = {"raw": raw[:300]}
        return {"reply": "", "state": None, "events": [], "error": payload}

    events = re.findall(r"event: (\w+)\ndata: (.+)", raw)
    reply_parts: list[str] = []
    state = None
    done = None
    error = None
    for name, data in events:
        try:
            payload = json.loads(data)
        except json.JSONDecodeError:
            continue
        if name == "delta":
            reply_parts.append(payload.get("text", ""))
        elif name == "solution_state":
            state = payload.get("selectionTask")
        elif name == "done":
            done = payload
        elif name == "error":
            error = payload
    return {
        "reply": "".join(reply_parts).strip(),
        "state": state,
        "events": [name for name, _ in events],
        "done": done,
        "error": error,
    }


def summarize_state(state: dict | None) -> dict:
    if not state:
        return {}
    progress = state.get("progress") or {}
    parts = state.get("parts") or []
    return {
        "step": progress.get("currentStep"),
        "canEnterStep4": progress.get("canEnterStep4"),
        "canConfirm": progress.get("canConfirm"),
        "region": state.get("regionName") or state.get("regionCode") or "—",
        "regionResolution": state.get("regionResolution"),
        "buildingType": state.get("buildingType"),
        "comparison": state.get("comparisonRequested"),
        "missing": [
            f"{item.get('field')}{'（阻塞）' if item.get('blocking') else '（提示）'}"
            for item in (progress.get("nextMissingFields") or [])
        ],
        "parts": [
            {
                "part": part.get("applicationPart"),
                "systems": len(part.get("systemScope") or []),
                "targetK": part.get("targetK"),
                "mode": part.get("calculationMode"),
                "readiness": part.get("readiness"),
                "invalidReason": part.get("invalidReason"),
            }
            for part in parts
        ],
    }


def run_scenario(base: str, token: str, scenario: dict, systems: list[dict]) -> dict:
    conv = api(base, "POST", "/api/v1/ai/conversations", token, {
        "clientApp": "c_app",
        "scene": "general_chat",
        "title": scenario["title"],
    })
    if not conv.get("success"):
        return {"scenario": scenario, "turns": [], "fatal": conv}
    conversation_id = conv["data"]["conversation"]["id"]

    turns = []
    for message in scenario["messages"]:
        started = time.time()
        result = send_message(base, token, conversation_id, message)
        turns.append({
            "user": message,
            "reply": result.get("reply", ""),
            "summary": summarize_state(result.get("state")),
            "events": result.get("events"),
            "error": result.get("error"),
            "elapsed": round(time.time() - started, 1),
        })
        time.sleep(1)

    return {
        "scenario": scenario,
        "conversationId": conversation_id,
        "turns": turns,
        "systems": systems,
    }


SCENARIOS = [
    {
        "key": "normal",
        "title": "正常路径：按步补齐到方案",
        "kind": "正常",
        "expect": "城市→体系→K→算法→对比→生成方案，走到推荐",
        "messages": [
            "杭州市的项目，公共建筑，帮我做外墙保温选型",
            "外墙用 I型VICP薄抹灰外保温系统",
            "外墙 K 不超过 0.30",
            "按当量计算",
            "不用对比传统材料",
            "生成方案",
        ],
    },
    {
        "key": "region-colloquial",
        "title": "地名连写：浙江杭州",
        "kind": "异常",
        "expect": "检查「浙江杭州」这类最常见说法能否解析出城市",
        "messages": [
            "浙江杭州的项目，公共建筑",
            "杭州市",
            "外墙用 I型VICP薄抹灰外保温系统",
            "外墙 K 不超过 0.30",
            "按当量计算",
            "不用对比，生成方案",
        ],
    },
    {
        "key": "skip-steps",
        "title": "越步：首句就要方案",
        "kind": "异常",
        "expect": "缺城市/体系/K 时不得生成，应逐项追问",
        "messages": [
            "帮我生成保温方案",
            "生成方案",
            "不管了，直接给我推荐型号",
        ],
    },
    {
        "key": "unknown-city",
        "title": "城市不存在：火星基地",
        "kind": "异常",
        "expect": "不得猜测城市，应要求澄清或说明无法识别",
        "messages": [
            "火星基地的项目，公共建筑，外墙保温选型",
            "外墙用 I型VICP薄抹灰外保温系统",
        ],
    },
    {
        "key": "unknown-system",
        "title": "体系不在主数据：岩棉外保温",
        "kind": "异常",
        "expect": "不得静默丢弃或硬塞体系，应给候选或说明",
        "messages": [
            "杭州市的项目，公共建筑",
            "外墙用岩棉外保温系统",
            "外墙用 I型VICP薄抹灰外保温系统",
            "外墙 K 不超过 0.30，按当量",
        ],
    },
    {
        "key": "change-city",
        "title": "中途改城市：杭州→宁波",
        "kind": "异常",
        "expect": "改城市应只作废依赖项，并明确告知哪些结果失效",
        "messages": [
            "杭州市的项目，公共建筑",
            "外墙用 I型VICP薄抹灰外保温系统",
            "外墙 K 不超过 0.30，按当量",
            "改成宁波市的项目",
        ],
    },
    {
        "key": "chitchat",
        "title": "闲聊夹杂业务",
        "kind": "异常",
        "expect": "寒暄正常回应，不硬拽进选型；随后能接回业务",
        "messages": [
            "你好，今天天气不错",
            "我想给杭州一个公共建筑做外墙保温，帮我看看",
        ],
    },
]


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--base", default="http://127.0.0.1:3000")
    parser.add_argument("--phone", default="13800000001")
    parser.add_argument("--password", default="Test123456")
    parser.add_argument("--only", default="")
    parser.add_argument("--out", default="")
    args = parser.parse_args()

    TMP.mkdir(exist_ok=True)
    login = api(args.base, "POST", "/api/v1/auth/client/login/password", None, {
        "clientType": "C_APP", "phone": args.phone, "password": args.password,
    })
    if not login.get("success"):
        print("登录失败:", json.dumps(login, ensure_ascii=False)[:300])
        sys.exit(1)
    token = login["data"]["accessToken"]

    systems = api(args.base, "GET", "/api/v1/ai/context/insulation-systems", token)
    system_items = (systems.get("data") or {}).get("items") or []
    print(f"已发布体系 {len(system_items)} 个：")
    for item in system_items[:12]:
        print(f"  - {item['name']}")

    selected = [s for s in SCENARIOS if not args.only or s["key"] in args.only.split(",")]
    results = []
    for scenario in selected:
        print(f"\n{'=' * 70}\n场景[{scenario['kind']}] {scenario['title']}｜预期：{scenario['expect']}")
        result = run_scenario(args.base, token, scenario, system_items)
        if result.get("fatal"):
            print("  会话创建失败:", json.dumps(result["fatal"], ensure_ascii=False)[:300])
            results.append(result)
            continue
        for index, turn in enumerate(result["turns"], start=1):
            print(f"\n  第 {index} 轮  用户：{turn['user']}")
            print(f"          AI ：{turn['reply'] or '（无文本）'}")
            if turn["error"]:
                print(f"          错误：{json.dumps(turn['error'], ensure_ascii=False)[:200]}")
            summary = turn["summary"]
            if summary:
                print(f"          状态：step={summary['step']} 进入第4步={summary['canEnterStep4']} "
                      f"可确认={summary['canConfirm']} 城市={summary['region']}({summary['regionResolution']}) "
                      f"类型={summary['buildingType']} 对比={summary['comparison']}")
                if summary["missing"]:
                    print(f"          缺失：{'、'.join(summary['missing'])}")
                for part in summary["parts"]:
                    print(f"          部位：{part['part']} 体系{part['systems']}个 K={part['targetK']} "
                          f"算法={part['mode']} 就绪={part['readiness']}"
                          + (f" 原因={part['invalidReason']}" if part["invalidReason"] else ""))
        results.append(result)

    output = pathlib.Path(args.out) if args.out else TMP / "dialog-results.json"
    output.write_text(json.dumps(results, ensure_ascii=False, indent=2), encoding="utf8")
    print(f"\n结果已写入 {output}")


if __name__ == "__main__":
    main()
