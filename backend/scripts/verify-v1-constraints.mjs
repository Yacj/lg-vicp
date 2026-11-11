/**
 * V1 迁移（0059-0063）的约束语义验证。
 *
 * 这些断言证明的是「迁移想表达的业务规则真的生效」，而不只是迁移能跑通：
 * - 城市同省同名唯一；
 * - 同一标准版本下外墙/屋面各自一行限值（旧索引不允许，这是本次关键改造）；
 * - 产品发布态与历史 status 机械同步、λ 区间形状合法；
 * - 同一体系同一厚度允许当量/分层各一行，但同口径不得重复（T11 的结构前提）。
 *
 * 每个用例独立事务并强制回滚，可对任何库反复执行，不写业务数据。
 * 用法：node scripts/verify-v1-constraints.mjs   （读取 .env + .env.dev 指定的隔离库）
 */
import postgres from 'postgres';
import { config } from 'dotenv';
config({ quiet: true }); config({ path: '.env.dev', quiet: true });
const url = new URL(process.env.DATABASE_URL); url.pathname = '/' + process.env.DATABASE_DB_NAME;
const sql = postgres(url.toString(), { max: 1, onnotice: () => {} });
const out = [];
/** 每个用例独立事务并强制回滚：库不留数据，正负例都可重复执行 */
async function run(name, fn, expectReject) {
  let rejected = null;
  try {
    await sql.begin(async tx => {
      await fn(tx);
      const marker = new Error('__rollback__');
      marker.rollbackOnly = true;
      throw marker;
    });
  } catch (e) {
    if (e.rollbackOnly) rejected = null;
    else rejected = e;
  }
  const pass = expectReject ? rejected !== null : rejected === null;
  out.push(`${pass ? 'PASS' : 'FAIL'} ${name}${rejected ? '（' + rejected.code + '）' : ''}`);
}
await run('regions 单行可写', tx => tx`insert into regions(code,name,level,province_code) values ('110100','测试市','CITY','110000')`, false);
await run('regions 同省同名重复被拒', async tx => {
  await tx`insert into regions(code,name,level,province_code) values ('110100','测试市','CITY','110000')`;
  await tx`insert into regions(code,name,level,province_code) values ('110101','测试市','CITY','110000')`;
}, true);
await run('同一标准版本下外墙与屋面各一行均允许', async tx => {
  await tx`insert into thermal_standard_limits(region_code,version,region_name,basis_code,basis_name,clause_ref,limit_k_value,application_part,building_type) values ('110100',1,'测试市','GB-TEST','测试标准','4.2.1',0.30,'EXTERNAL_WALL','PUBLIC')`;
  await tx`insert into thermal_standard_limits(region_code,version,region_name,basis_code,basis_name,clause_ref,limit_k_value,application_part,building_type) values ('110100',1,'测试市','GB-TEST','测试标准','4.2.2',0.25,'ROOF','PUBLIC')`;
}, false);
await run('同部位同类型重复限值被拒', async tx => {
  await tx`insert into thermal_standard_limits(region_code,version,region_name,basis_code,basis_name,clause_ref,limit_k_value,application_part,building_type) values ('110100',1,'测试市','GB-TEST','测试标准','4.2.1',0.30,'EXTERNAL_WALL','PUBLIC')`;
  await tx`insert into thermal_standard_limits(region_code,version,region_name,basis_code,basis_name,clause_ref,limit_k_value,application_part,building_type) values ('110100',1,'测试市','GB-TEST','测试标准','4.2.1',0.29,'EXTERNAL_WALL','PUBLIC')`;
}, true);
await run('catalog_products 发布态与 status 不一致被拒', tx => tx`insert into catalog_products(name,status,publish_status) values ('矛盾板','DISABLED','PUBLISHED')`, true);
await run('catalog_products λ 区间上限小于下限被拒', tx => tx`insert into catalog_products(name,status,publish_status,lambda_mode,thermal_conductivity,lambda_max) values ('坏区间','ACTIVE','PUBLISHED','RANGE',0.04,0.03)`, true);
await run('catalog_products 正常发布产品可写', tx => tx`insert into catalog_products(name,status,publish_status,product_category,thermal_conductivity,lambda_mode) values ('测试板','ACTIVE','PUBLISHED','VICP',0.005,'SINGLE')`, false);
await run('同一体系同一厚度允许当量与分层各一行', async tx => {
  const [{ id: userId }] = await tx`insert into users(display_name,role) values ('约束验证','NORMAL_USER') returning id`;
  const [{ id: sysId }] = await tx`insert into insulation_systems(code,name,system_type) values ('T-SYS','测试体系','EXTERNAL') returning id`;
  const [{ id: schemeId }] = await tx`insert into construction_schemes(system_id,scheme_code,name,substrate_material) values (${sysId},'A1-1','测试构造','灰砂砖') returning id`;
  const [{ id: seriesId }] = await tx`insert into product_series(code,name,status,evidence_source,evidence_ref,evidence_level) values ('T-SERIES','测试系列','PUBLISHED','x','x','A') returning id`;
  const [{ id: specId }] = await tx`insert into product_specs(series_id,spec_code,spec_class,thickness_mm,status,evidence_source,evidence_ref,evidence_level) values (${seriesId},'T-SPEC','I',25,'PUBLISHED','x','x','A') returning id`;
  const [{ id: setId }] = await tx`insert into thermal_reference_sets(code,name,status,evidence_source,evidence_ref,evidence_level) values ('T-SET','测试集','PUBLISHED','x','x','A') returning id`;
  const row = (mode) => tx`insert into thermal_reference_rows(set_id,scheme_id,product_spec_id,thickness_mm,product_thermal_resistance,total_thermal_resistance,k_value,raw_thickness,raw_product_resistance,raw_total_resistance,raw_k_value,evidence_source,evidence_ref,calculation_mode) values (${setId},${schemeId},${specId},25,4,4.3068,0.2322,'25','4','4.3068','0.2322','x','x',${mode})`;
  await row('EQUIVALENT');
  await row('LAYERED');
  void userId;
}, false);
await run('同一体系同一厚度同口径重复被拒', async tx => {
  const [{ id: sysId }] = await tx`insert into insulation_systems(code,name,system_type) values ('T-SYS','测试体系','EXTERNAL') returning id`;
  const [{ id: schemeId }] = await tx`insert into construction_schemes(system_id,scheme_code,name,substrate_material) values (${sysId},'A1-1','测试构造','灰砂砖') returning id`;
  const [{ id: seriesId }] = await tx`insert into product_series(code,name,status,evidence_source,evidence_ref,evidence_level) values ('T-SERIES','测试系列','PUBLISHED','x','x','A') returning id`;
  const [{ id: specId }] = await tx`insert into product_specs(series_id,spec_code,spec_class,thickness_mm,status,evidence_source,evidence_ref,evidence_level) values (${seriesId},'T-SPEC','I',25,'PUBLISHED','x','x','A') returning id`;
  const [{ id: setId }] = await tx`insert into thermal_reference_sets(code,name,status,evidence_source,evidence_ref,evidence_level) values ('T-SET','测试集','PUBLISHED','x','x','A') returning id`;
  const row = (mode) => tx`insert into thermal_reference_rows(set_id,scheme_id,product_spec_id,thickness_mm,product_thermal_resistance,total_thermal_resistance,k_value,raw_thickness,raw_product_resistance,raw_total_resistance,raw_k_value,evidence_source,evidence_ref,calculation_mode) values (${setId},${schemeId},${specId},25,4,4.3068,0.2322,'25','4','4.3068','0.2322','x','x',${mode})`;
  await row('EQUIVALENT');
  await row('EQUIVALENT');
}, true);
console.log(out.join('\n'));
const c = await sql`select (select count(*) from regions)::int regions,(select count(*) from thermal_reference_rows)::int rows,(select count(*) from catalog_products)::int products,(select count(*) from users)::int users`;
console.log('回滚后残留：' + JSON.stringify(c[0]));
await sql.end();
