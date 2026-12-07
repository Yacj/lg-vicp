-- 默认构造标记：客户《热工计算汇总表》中「热工计算默认外墙（屋面）编号」那一列。
-- 薄抹灰等系统的实际主墙体基本都是剪力墙（A1-1），其它构造（A1-2/A1-3/A1-4）
-- 基层导热系数低，一参与计算就会被选成"更薄达标"，与工程实际不符。
-- 因此默认只让 is_default = true 的构造参与节能计算；客户点名其它构造时才纳入。
ALTER TABLE "construction_schemes" ADD COLUMN IF NOT EXISTS "is_default" boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS "construction_schemes_system_default_idx" ON "construction_schemes" ("system_id", "is_default");
