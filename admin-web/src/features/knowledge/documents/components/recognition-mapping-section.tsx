import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link2 } from 'lucide-react'
import { fetchPublishedConstructionSchemes } from '@/api/modules/construction'
import { fetchPublishedProductSpecs } from '@/api/modules/masterdata'
import type { PageRecognitionOption, PageRecognitionSystem } from '@/types/knowledge'
import { cn } from '@/lib/utils'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'

type Option = { label: string, value: string }

/**
 * 正式数据映射：把识别出的构造对到已发布的正式构造方案 / 产品规格。
 *
 * 不映射也可以确认——后端会按构造编号、厚度与规格类型自动匹配；
 * 映射过的值随结构化草稿一起提交，优先级高于自动匹配。
 * 换构造方案时必须清空原产品规格，否则会提交属于其它方案的规格。
 */
export function RecognitionMappingSection({
  systems,
  disabled,
  onChange,
}: {
  systems: PageRecognitionSystem[]
  disabled?: boolean
  onChange: (systems: PageRecognitionSystem[]) => void
}) {
  const schemesQuery = useQuery({
    queryFn: ({ signal }) => fetchPublishedConstructionSchemes({}, signal),
    queryKey: ['published-construction-schemes'],
    staleTime: 5 * 60_000,
  })

  const specsQuery = useQuery({
    queryFn: ({ signal }) =>
      fetchPublishedProductSpecs({ page: 1, pageSize: 200 }, signal),
    queryKey: ['published-product-specs'],
    staleTime: 5 * 60_000,
  })

  const schemes = useMemo(
    () => schemesQuery.data?.items ?? [],
    [schemesQuery.data]
  )
  const specs = useMemo(
    () => specsQuery.data?.items ?? [],
    [specsQuery.data]
  )

  const patchSystem = (
    index: number,
    patch: Partial<PageRecognitionSystem>
  ) => {
    onChange(systems.map((item, i) => (i === index ? { ...item, ...patch } : item)))
  }

  const patchOption = (
    systemIndex: number,
    optionIndex: number,
    patch: Partial<PageRecognitionOption>
  ) => {
    onChange(
      systems.map((system, i) => {
        if (i !== systemIndex) {
          return system
        }
        return {
          ...system,
          options: (system.options ?? []).map((option, j) =>
            j === optionIndex ? { ...option, ...patch } : option
          ),
        }
      })
    )
  }

  if (!systems.length) {
    return null
  }

  const loadFailed = schemesQuery.isError || specsQuery.isError

  return (
    <div
      aria-label='关联正式数据'
      className='grid gap-2 rounded-md border border-split bg-muted/30 p-2.5'
      role='group'
    >
      <div className='flex flex-wrap items-center gap-x-2 gap-y-1'>
        <Link2 className='size-3.5 text-muted-foreground' />
        <p className='text-sm font-medium'>关联正式数据</p>
        <span className='text-[11px] text-muted-foreground'>
          不选则确认时按构造编号 / 厚度自动匹配
        </span>
      </div>

      {loadFailed ? (
        <p className='text-xs text-destructive'>
          正式数据字典加载失败，可先不映射直接确认。
        </p>
      ) : null}

      <div className='grid gap-2.5'>
        {systems.map((system, systemIndex) => {
          const code = system.constructionCode?.trim()
          const schemeItems: Option[] = schemes
            .filter((item) => !code || item.schemeCode === code)
            .map((item) => ({
              label: `${item.name} · ${item.schemeCode}`,
              value: item.id,
            }))
          return (
            <div
              key={`system-${systemIndex}`}
              className='grid gap-1.5 rounded-sm border border-split bg-card px-2.5 py-2'
            >
              <div className='grid gap-1'>
                <div className='flex items-center justify-between gap-2'>
                  <span className='text-xs text-muted-foreground'>
                    正式构造方案
                    {system.constructionCode
                      ? ` · ${system.constructionCode}`
                      : ''}
                  </span>
                  <span
                    className={cn(
                      'text-[11px]',
                      system.schemeId
                        ? 'text-primary'
                        : 'text-muted-foreground'
                    )}
                  >
                    {system.schemeId ? '已映射' : '未映射'}
                  </span>
                </div>
                <Select
                  items={schemeItems}
                  value={system.schemeId ?? ''}
                  onValueChange={(value) =>
                    patchSystem(systemIndex, {
                      schemeId: value || null,
                      // 换方案后原产品规格可能不属于该方案，统一清空避免不兼容映射
                      options: (system.options ?? []).map((option) => ({
                        ...option,
                        catalogProductId: null,
                        productSpecId: null,
                      })),
                    })
                  }
                >
                  <SelectTrigger
                    className='h-8 w-full text-xs'
                    disabled={disabled}
                  >
                    <SelectValue placeholder='选择已发布的正式构造方案' />
                  </SelectTrigger>
                  <SelectContent>
                    {schemeItems.length === 0 ? (
                      <SelectItem disabled value='__empty'>
                        没有匹配的构造方案
                      </SelectItem>
                    ) : (
                      schemeItems.map((option) => (
                        <SelectItem key={option.value} value={option.value}>
                          {option.label}
                        </SelectItem>
                      ))
                    )}
                  </SelectContent>
                </Select>
              </div>

              {(system.options ?? []).map((option, optionIndex) => {
                const specItems: Option[] = specs
                  .filter(
                    (spec) =>
                      (option.thicknessMm == null ||
                        spec.thicknessMm === option.thicknessMm) &&
                      (!system.specClass || spec.specClass === system.specClass)
                  )
                  .map((spec) => ({
                    label: `${spec.specCode} · ${spec.specClass}型 · ${spec.thicknessMm}mm`,
                    value: spec.id,
                  }))
                return (
                  <div
                    key={`option-${optionIndex}`}
                    className='ml-2 grid gap-1 border-l border-split pl-2'
                  >
                    <div className='flex items-center justify-between gap-2'>
                      <span className='text-xs text-muted-foreground'>
                        正式产品规格
                        {option.thicknessMm != null
                          ? ` · ${option.thicknessMm}mm`
                          : ''}
                      </span>
                      <span
                        className={cn(
                          'text-[11px]',
                          option.productSpecId
                            ? 'text-primary'
                            : 'text-muted-foreground'
                        )}
                      >
                        {option.productSpecId ? '已映射' : '未映射'}
                      </span>
                    </div>
                    <Select
                      items={specItems}
                      value={option.productSpecId ?? ''}
                      onValueChange={(value) =>
                        patchOption(systemIndex, optionIndex, {
                          // 已发布规格列表不带目录 id，这里只回填规格本身
                          catalogProductId: null,
                          productSpecId: value || null,
                        })
                      }
                    >
                      <SelectTrigger
                        className='h-8 w-full text-xs'
                        disabled={disabled}
                      >
                        <SelectValue
                          placeholder={
                            option.thicknessMm == null
                              ? '先填写厚度再选择规格'
                              : `选择 ${option.thicknessMm}mm 对应的正式规格`
                          }
                        />
                      </SelectTrigger>
                      <SelectContent>
                        {specItems.length === 0 ? (
                          <SelectItem disabled value='__empty'>
                            没有匹配的产品规格
                          </SelectItem>
                        ) : (
                          specItems.map((item) => (
                            <SelectItem key={item.value} value={item.value}>
                              {item.label}
                            </SelectItem>
                          ))
                        )}
                      </SelectContent>
                    </Select>
                  </div>
                )
              })}
            </div>
          )
        })}
      </div>
    </div>
  )
}
