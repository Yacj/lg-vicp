<script setup lang="ts">
import type { ClientSelectableDepartment, ProjectVisibility } from '@/api/types'
import type { ProjectPublicScope, ProjectVisibilityMode } from '@/utils/projectVisibility'
import {
  autoSelectDepartmentId,
  canSelectDepartmentVisibility,
  visibilityFromSelection,
  visibilityModeOf,
  visibilityScopeOf,
} from '@/utils/projectVisibility'

const props = defineProps<{
  departments: ClientSelectableDepartment[]
  departmentsLoading?: boolean
  /** 历史参数保留兼容；PUBLIC 现已可写，不再展示「历史公开」提示。 */
  legacyPublic?: boolean
}>()

const visibility = defineModel<ProjectVisibility | ''>('visibility', { required: true })
const visibleDepartmentId = defineModel<string>('visibleDepartmentId', { required: true })
const includeChildDepartments = defineModel<boolean>('includeChildDepartments', { required: true })

type VisibilityMode = ProjectVisibilityMode
type PublicScope = ProjectPublicScope

/**
 * 两级交互：私有 / 公开 —— 公开下再选 全部 / 部门。
 * 存储值仍是 PRIVATE / PUBLIC / DEPARTMENT，后端 schema 不变。
 */
const mode = computed<VisibilityMode>({
  get: () => visibilityModeOf(visibility.value),
  set: (next) => {
    visibility.value = visibilityFromSelection(next, scope.value)
  },
})

const scope = computed<PublicScope>({
  get: () => visibilityScopeOf(visibility.value),
  set: (next) => {
    visibility.value = visibilityFromSelection(mode.value, next)
  },
})

const departmentSheetVisible = ref(false)
const lastDepartmentId = ref('')
const canUseDepartment = computed(() => canSelectDepartmentVisibility(props.departments))
const selectedDepartment = computed(() => props.departments.find(item => item.id === visibleDepartmentId.value))
const departmentLabel = computed(() => selectedDepartment.value?.pathName || selectedDepartment.value?.name || '')
const departmentActions = computed(() => props.departments.map(item => ({
  name: item.pathName || item.name,
})))
const departmentPlaceholder = computed(() => {
  if (props.departmentsLoading) {
    return '正在加载部门'
  }
  return canUseDepartment.value ? '请选择部门' : '暂无可选部门'
})

const visibilityRadioStyle = [
  '--wot-radio-button-bg: var(--app-bg-surface)',
  '--wot-radio-button-checked-bg: var(--app-action-primary-soft)',
  '--wot-radio-button-border-radius: 12rpx',
  '--wot-radio-button-min-width: 0',
  '--wot-radio-button-max-width: none',
  '--wot-radio-button-margin: 0',
  '--wot-radio-button-padding: 22rpx 28rpx',
  '--wot-radio-label-color: var(--app-text-secondary)',
  '--wot-radio-label-font-size: 28rpx',
].join(';')

watch(visibility, (next, prev) => {
  if (next === 'DEPARTMENT') {
    if (!visibleDepartmentId.value) {
      visibleDepartmentId.value = lastDepartmentId.value || autoSelectDepartmentId(props.departments, '')
    }
    return
  }
  if (prev === 'DEPARTMENT') {
    // 切走时记住选择，回来能还原；同时清空避免部门字段被误提交。
    lastDepartmentId.value = visibleDepartmentId.value
    visibleDepartmentId.value = ''
  }
})

// 部门列表异步到达时补选（系统里只有一个部门时才自动选中）。
// 列表为空/加载中时直接返回：编辑态下父组件已回填部门 ID，不能被空列表清空。
watch(
  () => [props.departments, props.departmentsLoading] as const,
  () => {
    if (visibility.value !== 'DEPARTMENT' || props.departmentsLoading || props.departments.length === 0) {
      return
    }
    visibleDepartmentId.value = autoSelectDepartmentId(
      props.departments,
      visibleDepartmentId.value || lastDepartmentId.value,
    )
  },
  { immediate: true },
)

function selectScope(next: PublicScope) {
  if (next === 'DEPARTMENT' && !canUseDepartment.value) {
    return
  }
  scope.value = next
}

function openDepartmentSheet() {
  if (!canUseDepartment.value || props.departments.length <= 1) {
    return
  }
  departmentSheetVisible.value = true
}

function handleDepartmentSelect({ index }: { index: number }) {
  const department = props.departments[index]
  if (department) {
    visibleDepartmentId.value = department.id
  }
}
</script>

<template>
  <view class="project-visibility-fields">
    <view class="project-visibility-fields__title">
      项目可见范围
    </view>
    <wd-radio-group
      v-model="mode"
      direction="horizontal"
      type="button"
      :custom-style="visibilityRadioStyle"
    >
      <wd-radio value="PRIVATE">
        私有
      </wd-radio>
      <wd-radio value="PUBLIC">
        公开
      </wd-radio>
    </wd-radio-group>

    <template v-if="mode === 'PUBLIC'">
      <wd-radio-group
        v-model="scope"
        class="project-visibility-fields__scope"
        direction="horizontal"
        type="button"
        :custom-style="visibilityRadioStyle"
      >
        <wd-radio value="ALL">
          全部
        </wd-radio>
        <wd-radio
          value="DEPARTMENT"
          :disabled="!canUseDepartment && !departmentsLoading"
          @click="selectScope('DEPARTMENT')"
        >
          部门
        </wd-radio>
      </wd-radio-group>

      <template v-if="scope === 'DEPARTMENT'">
        <view
          class="project-visibility-fields__picker"
          :class="{ 'is-disabled': !canUseDepartment || departments.length <= 1 }"
          @click="openDepartmentSheet"
        >
          <text :class="departmentLabel ? 'project-visibility-fields__value' : 'project-visibility-fields__placeholder'">
            {{ departmentLabel || departmentPlaceholder }}
          </text>
          <wd-icon v-if="departments.length > 1" name="right" size="28rpx" color="var(--app-text-tertiary)" />
        </view>

        <view class="project-visibility-fields__children mt-3">
          <wd-checkbox v-model="includeChildDepartments" shape="square">
            包含下级部门
          </wd-checkbox>
        </view>
      </template>
    </template>

    <wd-action-sheet
      v-model="departmentSheetVisible"
      :actions="departmentActions"
      cancel-text="取消"
      :z-index="2000"
      @select="handleDepartmentSelect"
    />
  </view>
</template>

<style lang="scss" scoped>
.project-visibility-fields__title {
  margin-bottom: 16rpx;
  color: var(--app-text-primary);
  font-size: 28rpx;
  line-height: 40rpx;
}

.project-visibility-fields :deep(.wd-radio-group) {
  display: flex;
  width: 100%;
  gap: 20rpx;
}

.project-visibility-fields :deep(.wd-radio.is-button) {
  flex: 1;
  width: 0;
  min-width: 0;
  max-width: none;
  margin: 0;
}

.project-visibility-fields__scope {
  margin-top: 20rpx;
}

.project-visibility-fields__picker {
  display: flex;
  min-height: 80rpx;
  align-items: center;
  justify-content: space-between;
  margin-top: 16rpx;
  padding: 0 24rpx;
  border-radius: 8rpx;
  background: var(--app-bg-drawer);
}

.project-visibility-fields__picker.is-disabled {
  opacity: 0.6;
}

.project-visibility-fields__value {
  color: var(--app-text-primary);
  font-size: 28rpx;
}

.project-visibility-fields__placeholder {
  color: var(--app-text-tertiary);
  font-size: 28rpx;
}

.project-visibility-fields__children {
  color: var(--app-text-secondary);
}
</style>
