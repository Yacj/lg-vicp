"""
解析《知识库.docx》中的图集热工计算参考选用表 → 结构化档位 JSON。

表结构（一家一张表，33 张）：
    表名（含分系统型别）
    编号（外墙A1-1 / 屋面B2-3 …）
      外 / 内
      第 1 层：名称 + 厚度 + λ + α + 层热阻
      传热阻 R 序列（T 个，可能跨 2 行）
      传热系数 K 序列（T 个，可能跨 2 行）
      其余层：名称 + 厚度 + λ + α + 层热阻
    注：内表面换热阻 0.11，外表面换热阻 0.04

保温层是"变厚度"层：先给第一档的 厚度/λ/α/层热阻，后续每档只给 (厚度, 层热阻)。

校验不变量：K[i] ≈ 1 / R[i]（误差 < 2%），不满足则该编号标记为可疑，不静默丢弃。

用法：python scripts/parse_knowledge_atlas.py > ../plan/atlas_rows.json
"""

from __future__ import annotations

import json
import re
import sys
import zipfile
from pathlib import Path

DOCX = Path("../plan/知识库.docx")
ID_RE = re.compile(r"^(外墙|屋面|屋顶)\s*([A-Z]?)(\d+)-(\d+)$")
NUM_RE = re.compile(r"^-?\d+(?:\.\d+)?$")
LAYER_RE = re.compile(r"^\d+\s*[.．、]\s*[^\d\s]")
TABLE_TITLE_RE = re.compile(r"参考选用表\s*[（(]([^）)]+)[）)]")
INSULATION_HINTS = ("VICP复合保温板", "VICP复合外模板", "保温板", "真空绝热板")


def read_lines() -> list[str]:
    with zipfile.ZipFile(DOCX) as z:
        xml = z.read("word/document.xml").decode("utf-8", "ignore")
    xml = re.sub(r"</w:p>", "\n", xml)
    text = re.sub(r"<[^>]+>", "", xml)
    return [line.strip() for line in text.split("\n") if line.strip()]


def numbers(line: str) -> list[float] | None:
    tokens = line.replace("∽", " ").split()
    if not tokens or not all(NUM_RE.match(tok) for tok in tokens):
        return None
    return [float(tok) for tok in tokens]


def find_series(block: list[str], expected: int) -> tuple[list[float], list[float]] | None:
    """在块内找出 R、K 两个等长数列，用 K≈1/R 定位切分点。"""
    flat: list[float] = []
    for line in block:
        nums = numbers(line)
        if nums:
            flat.extend(nums)
    if len(flat) < expected * 2:
        return None
    best: tuple[float, int] | None = None
    for start in range(0, len(flat) - expected * 2 + 1):
        r_part = flat[start:start + expected]
        k_part = flat[start + expected:start + expected * 2]
        if any(r <= 0 for r in r_part) or any(k <= 0 for k in k_part):
            continue
        err = sum(abs(k - 1.0 / r) / (1.0 / r) for r, k in zip(r_part, k_part)) / expected
        if best is None or err < best[0]:
            best = (err, start)
    if best is None or best[0] > 0.02:
        return None
    start = best[1]
    return flat[start:start + expected], flat[start + expected:start + expected * 2]


# 表格表头残片（出现在块内时忽略，不作为层名）
HEADER_NOISE = {"外", "内", "编号", "构造简图", "构造层", "分层厚度", "导热系数", "修正系数", "热阻"}


def split_segments(lines: list[str]) -> list[tuple[str | None, list[float]]]:
    """按层名切段，返回 [(层名, 该段内所有数字)]。

    层名**不要求带序号**：图集里既有「5.I型VICP复合保温板」，也有「岩棉条」「VICP复合外模板」
    这类不带序号的层名（部分还因竖排被拆成多个短行）。
    规则：不含数字的行视为层名（多个连续短行会形成只有层名、没有数字的段，无害）。
    """
    segments: list[tuple[str | None, list[float]]] = [(None, [])]
    for line in lines:
        parsed = numbers(line)
        if parsed is None:
            if line not in HEADER_NOISE:
                segments.append((line, []))
            continue
        segments[-1][1].extend(parsed)
    return segments


def derive_thicknesses(nums: list[float]) -> list[float]:
    """变厚度层：首 4 个数是 厚度/λ/α/层热阻，之后每 2 个是 (厚度, 层热阻)。"""
    if len(nums) < 4:
        return []
    out = [nums[0]]
    i = 4
    while i + 1 < len(nums):
        out.append(nums[i])
        i += 2
    return out


def detect_mode(block: list[str]) -> str:
    """分层表会把保温板拆成「真空绝热板 + 包覆浆料」；当量表里保温板是单层。"""
    compact = "".join(line.replace(" ", "") for line in block)
    return "LAYERED" if ("真空绝热板" in compact or "包覆浆料" in compact) else "EQUIVALENT"


def extract_block(block: list[str]) -> tuple[str | None, list[float], list[float], list[float]] | None:
    """返回 (变厚度层名, 厚度[], R[], K[])；序列长度决定档位，厚度取前 N 个。"""
    segments = split_segments(block)
    # 候选序列：任一层的 4 个基础值之后的数字（通常紧跟第 1 层）
    best = None
    for seg_index, (name, nums) in enumerate(segments):
        if len(nums) < 6:
            continue
        tail = nums[4:]
        if len(tail) % 2 != 0:
            continue
        t = len(tail) // 2
        r_part, k_part = tail[:t], tail[t:]
        if any(v <= 0 for v in r_part) or any(v <= 0 for v in k_part):
            continue
        err = sum(abs(k - 1.0 / r) / (1.0 / r) for r, k in zip(r_part, k_part)) / t
        if err > 0.02:
            continue
        # 厚度越大热阻越大、K 越小：不满足说明切分错了
        if any(b <= a for a, b in zip(r_part, r_part[1:])):
            continue
        if any(b >= a for a, b in zip(k_part, k_part[1:])):
            continue
        if best is None or err < best[0] or (abs(err - best[0]) <= 1e-9 and t > best[2]):
            best = (err, name, t, r_part, k_part, seg_index)
    if best is None:
        return None
    _, series_owner, t, r_part, k_part, series_index = best

    # 变厚度层：数字最多的层（薄抹灰=VICP 板；外贴热固=聚苯板）
    # 排除承载 R/K 序列的那一段，否则会把序列数字当成厚度
    candidates = [(i, seg) for i, seg in enumerate(segments) if seg[0] and i != series_index]
    if not candidates:
        return None
    variable = max(candidates, key=lambda item: len(item[1][1]))[1]
    thicknesses = derive_thicknesses(variable[1])[:t]
    if len(thicknesses) < t:
        return None
    # 厚度必须递增、K 必须随厚度递减，否则说明对齐错了
    if any(b <= a for a, b in zip(thicknesses, thicknesses[1:])) or any(b > a for a, b in zip(k_part, k_part[1:])):
        return None
    return variable[0], thicknesses, r_part, k_part


def main() -> None:
    lines = read_lines()
    tables: list[dict] = []
    current_system: str | None = None
    blocks: list[tuple[str, list[str]]] = []
    buffer: list[str] = []
    current_id: str | None = None

    def flush() -> None:
        nonlocal buffer, current_id
        if current_id and buffer:
            blocks.append((current_id, buffer))
        buffer, current_id = [], None

    for line in lines:
        title = TABLE_TITLE_RE.search(line)
        if title:
            flush()
            for block_id, block in blocks:
                tables.append({"system": current_system, "code": block_id, "lines": block})
            blocks = []
            current_system = title.group(1).strip()
            continue
        if ID_RE.match(line):
            flush()
            current_id = line.replace(" ", "")
            continue
        if current_id:
            buffer.append(line)
    flush()
    for block_id, block in blocks:
        tables.append({"system": current_system, "code": block_id, "lines": block})

    rows: list[dict] = []
    seen_rows: set[tuple[str, str, float, str]] = set()
    suspicious: list[dict] = []
    per_system: dict[str, int] = {}
    for table in tables:
        system, code, block = table["system"], table["code"], table["lines"]
        extracted = extract_block(block)
        if not extracted:
            suspicious.append({"system": system, "code": code,
                               "reason": "疑似合并单元格导致数值错位（如砌块厚度被挤入保温板行），需对照原表人工核对"})
            continue
        layer_name, thicknesses, r_series, k_series = extracted
        mode = detect_mode(block)
        for thickness, r_total, k_value in zip(thicknesses, r_series, k_series):
            key = (system, code, round(thickness, 2), mode)
            if key in seen_rows:
                continue  # 续表重复块，保留首次
            seen_rows.add(key)
            rows.append({
                "system": system,
                "code": code,
                "calculationMode": mode,
                "insulationLayer": layer_name,
                "thicknessMm": thickness,
                "totalResistance": round(r_total, 4),
                "kValue": round(k_value, 4),
            })
        per_system[system] = per_system.get(system, 0) + len(thicknesses)

    result = {
        "source": str(DOCX),
        "tableCount": len({t["system"] for t in tables if t["system"]}),
        "codeCount": len(tables),
        "rowCount": len(rows),
        "perSystem": per_system,
        "suspicious": suspicious,
        "rows": rows,
    }
    json.dump(result, sys.stdout, ensure_ascii=False, indent=1)
    print(f"\n表 {result['tableCount']} 张 / 编号 {result['codeCount']} 个 / 档位 {result['rowCount']} 行 / 可疑 {len(suspicious)}",
          file=sys.stderr)


if __name__ == "__main__":
    main()
