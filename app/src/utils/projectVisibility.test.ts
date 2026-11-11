import {
  autoSelectDepartmentId,
  buildProjectVisibilityPayload,
  canSelectDepartmentVisibility,
  formatDepartmentVisibilityDetails,
  formatProjectVisibilitySummary,
  isWriteVisibility,
  PROJECT_WRITE_VISIBILITIES,
  projectListApiName,
  projectListEmptyTitle,
  projectListScopeOf,
  projectVisibilityLabel,
  resolveDepartmentName,
  resolveProjectListKind,
  visibilityFromSelection,
  visibilityModeOf,
  visibilityScopeOf,
} from './projectVisibility.ts'

let failed = 0
let passed = 0

function assert(condition: unknown, name: string) {
  if (condition) {
    passed += 1
    console.log(`ok  ${name}`)
    return
  }
  failed += 1
  console.error(`FAIL  ${name}`)
}

assert(PROJECT_WRITE_VISIBILITIES.join(',') === 'PRIVATE,PUBLIC,DEPARTMENT', '可写可见范围含私有/公开/部门')
assert(isWriteVisibility('PRIVATE') && isWriteVisibility('PUBLIC') && isWriteVisibility('DEPARTMENT'), '三种可见范围均可写')
assert(!isWriteVisibility('ALL'), 'ALL 只是视图过滤，不是存储权限类型')
assert(projectVisibilityLabel('PUBLIC') === '公开', '公开文案')
assert(projectVisibilityLabel('DEPARTMENT') === '按部门公开', '部门文案')
assert(projectVisibilityLabel('PRIVATE') === '私有', '私有文案')

// 两级交互：私有 / 公开（全部 / 部门）
assert(visibilityModeOf('PRIVATE') === 'PRIVATE', '私有归入一级「私有」')
assert(visibilityModeOf('PUBLIC') === 'PUBLIC', '全部登录用户归入一级「公开」')
assert(visibilityModeOf('DEPARTMENT') === 'PUBLIC', '按部门公开归入一级「公开」')
assert(visibilityScopeOf('PUBLIC') === 'ALL', '公开默认子选项为全部')
assert(visibilityScopeOf('DEPARTMENT') === 'DEPARTMENT', '部门项目回填子选项为部门')
assert(visibilityFromSelection('PUBLIC', 'ALL') === 'PUBLIC', '公开+全部 → PUBLIC')
assert(visibilityFromSelection('PUBLIC', 'DEPARTMENT') === 'DEPARTMENT', '公开+部门 → DEPARTMENT')
assert(visibilityFromSelection('PRIVATE', 'DEPARTMENT') === 'PRIVATE', '私有优先，不带部门子选项')
assert(visibilityFromSelection('PUBLIC', visibilityScopeOf('PRIVATE')) === 'PUBLIC', '从私有点公开默认落到全部')

const none = buildProjectVisibilityPayload({ visibility: 'PRIVATE', visibleDepartmentId: 'dept-1', includeChildDepartments: true })
assert(none.ok && !('visibleDepartmentId' in none.data) && !('includeChildDepartments' in none.data), 'PRIVATE 不提交部门字段')

const publicPayload = buildProjectVisibilityPayload({ visibility: 'PUBLIC', visibleDepartmentId: 'dept-1' })
assert(publicPayload.ok && publicPayload.data.visibility === 'PUBLIC', 'PUBLIC 可提交')
assert(publicPayload.ok && !('visibleDepartmentId' in publicPayload.data), 'PUBLIC 不提交部门字段')

const missingDept = buildProjectVisibilityPayload({ visibility: 'DEPARTMENT' })
assert(!missingDept.ok && missingDept.error.includes('选择部门'), 'DEPARTMENT 必须选择部门')

const noDeptAccount = buildProjectVisibilityPayload({
  visibility: 'DEPARTMENT',
  visibleDepartmentId: 'dept-1',
  departments: [],
})
assert(!noDeptAccount.ok && noDeptAccount.error.includes('暂无可选部门'), '系统无部门时不能提交 DEPARTMENT')

const unknownVisibility = buildProjectVisibilityPayload({ visibility: 'ALL' })
assert(!unknownVisibility.ok && unknownVisibility.error === '请选择私有或公开', '未知可见范围被拒绝')

const departmentPayload = buildProjectVisibilityPayload({
  visibility: 'DEPARTMENT',
  visibleDepartmentId: 'dept-tech',
  includeChildDepartments: true,
  departments: [{ id: 'dept-tech' }],
})
assert(
  departmentPayload.ok
  && departmentPayload.data.visibility === 'DEPARTMENT'
  && departmentPayload.data.visibleDepartmentId === 'dept-tech'
  && departmentPayload.data.includeChildDepartments === true,
  'DEPARTMENT 提交部门与包含下级',
)

const withoutChildren = buildProjectVisibilityPayload({
  visibility: 'DEPARTMENT',
  visibleDepartmentId: 'dept-tech',
  includeChildDepartments: false,
  departments: [{ id: 'dept-tech' }],
})
assert(withoutChildren.ok && withoutChildren.data.includeChildDepartments === false, '可不包含下级部门')

const foreignDepartment = buildProjectVisibilityPayload({
  visibility: 'DEPARTMENT',
  visibleDepartmentId: 'dept-other',
  departments: [{ id: 'dept-tech' }],
})
assert(!foreignDepartment.ok && foreignDepartment.error.includes('不存在或已删除'), '部门不在候选列表时拒绝提交')

// 部门不再要求本人属于：只要部门在候选列表里就允许提交。
const crossDepartment = buildProjectVisibilityPayload({
  visibility: 'DEPARTMENT',
  visibleDepartmentId: 'dept-west',
  includeChildDepartments: false,
  departments: [{ id: 'dept-tech' }, { id: 'dept-west' }],
})
assert(crossDepartment.ok && crossDepartment.data.visibleDepartmentId === 'dept-west', '可公开给本人未加入的部门')

assert(!canSelectDepartmentVisibility([]), '无部门时禁用部门可见')
assert(canSelectDepartmentVisibility([{ id: 'a' }]), '有部门时允许部门可见')
assert(autoSelectDepartmentId([{ id: 'only' }]) === 'only', '仅一个部门时自动选择')
assert(autoSelectDepartmentId([{ id: 'a' }, { id: 'b' }]) === '', '多个部门不自动选择')
assert(autoSelectDepartmentId([{ id: 'a' }, { id: 'b' }], 'b') === 'b', '已选部门保持不变')

assert(resolveDepartmentName('dept-1', [{ id: 'dept-1', name: '技术部' }]) === '技术部', '用可选部门名展示')
assert(resolveDepartmentName('secret-id', [], '技术部') === '技术部', '优先使用 Backend 附带部门名')
assert(resolveDepartmentName('secret-id', []) === '', '没有部门名时不暴露 departmentId')

assert(
  formatDepartmentVisibilityDetails({
    visibility: 'DEPARTMENT',
    departmentName: '技术部',
    includeChildDepartments: true,
  }).join(' / ') === '技术部 / 包含下级部门',
  '部门可见可展示部门名与下级',
)
assert(formatDepartmentVisibilityDetails({ visibility: 'PUBLIC', departmentName: '技术部' }).length === 0, '公开不展示部门细节')
assert(
  formatProjectVisibilitySummary({ visibility: 'PUBLIC' }) === '公开',
  '列表行公开文案',
)
assert(
  formatProjectVisibilitySummary({ visibility: 'DEPARTMENT', departmentName: '技术部', includeChildDepartments: true })
    === '按部门公开 · 技术部 · 包含下级部门',
  '列表行部门文案',
)

assert(projectListScopeOf('ALL') === 'ALL', '全部 Tab 传 scope=ALL')
assert(projectListScopeOf('PUBLIC') === 'PUBLIC', '公开 Tab 传 scope=PUBLIC')
assert(projectListScopeOf('PRIVATE') === 'PRIVATE', '私有 Tab 传 scope=PRIVATE')
assert(projectListEmptyTitle('ALL', false) === '暂无项目', '全部空态')
assert(projectListEmptyTitle('PUBLIC', false) === '暂无公开项目', '公开空态')
assert(projectListEmptyTitle('PRIVATE', false) === '暂无私有项目', '私有空态')
assert(projectListEmptyTitle('PRIVATE', true) === '没有找到匹配项目', '搜索空态优先')

assert(resolveProjectListKind('public') === 'public', '公开案例入口解析为 public')
assert(resolveProjectListKind('mine') === 'mine', '我的项目不走 public')
assert(projectListApiName('mine') === 'getMy', '我的项目调用 getMy')
assert(projectListApiName('public') === 'getPublic', '公开项目调用 getPublic')

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) {
  throw new Error(`projectVisibility tests failed: ${failed}`)
}
