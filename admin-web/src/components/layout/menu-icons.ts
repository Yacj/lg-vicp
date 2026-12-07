/**
 * 菜单图标解析。
 *
 * 方案：统一用 lucide-react（项目已内置、与 shadcn 同一套 1.5px 线条风格、
 * 按需打包，不额外引一套图标库），不自行绘制 SVG。
 *
 * 后端菜单的 `icon` 只有部分目录有值且是旧 TDesign 写法（`tdesign:app`、
 * `settings`），叶子菜单基本为空。因此解析顺序为：
 *   1. `lucide:Name` —— 菜单管理里新选的值，精确命中图标目录；
 *   2. `tdesign:stem` / 裸 stem —— 兼容存量数据，走 TDesign → lucide 别名表；
 *   3. 路由路径 —— 后端没配图标时按路径给语义图标，避免整列都是同一个占位圆点；
 *   4. 兜底图标（目录 Folder / 菜单 Circle），保证渲染永不失败。
 */
import {
  ArrowLeftRight,
  Award,
  Blocks,
  BookMarked,
  BookOpen,
  Boxes,
  Briefcase,
  Bug,
  Building2,
  Calculator,
  ChartColumn,
  ChartPie,
  Circle,
  ClipboardCheck,
  CloudDownload,
  Cpu,
  Database,
  FileCheck,
  FileStack,
  FileText,
  Files,
  Folder,
  FolderTree,
  GitCompare,
  Globe,
  History,
  House,
  KeyRound,
  Layers,
  LayoutDashboard,
  LayoutGrid,
  Library,
  ListChecks,
  ListTree,
  MapPin,
  MessagesSquare,
  Network,
  Package,
  Ruler,
  ScrollText,
  Search,
  Server,
  Settings,
  Settings2,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  SquareStack,
  Tags,
  Terminal,
  ThumbsUp,
  Users,
  Workflow,
  Wrench,
  type LucideIcon,
} from 'lucide-react'

export interface MenuIconOption {
  /** 写入后端菜单 `icon` 字段的值 */
  value: string
  label: string
  keywords: readonly string[]
}

/**
 * 存量图标值 → lucide。键是旧 TDesign 清单的 stem（`tdesign:` 前缀会被剥掉），
 * 同时收录旧 B 端 `legacyAliases` 里的裸名（`role`、`user`、`system` 等）。
 */
const STEM_ICON_MAP: Readonly<Record<string, LucideIcon>> = Object.freeze({
  app: LayoutGrid,
  book: BookOpen,
  'book-open': Library,
  building: Building2,
  'building-1': Building2,
  chart: ChartColumn,
  'cloud-download': CloudDownload,
  control: LayoutDashboard,
  'control-platform': LayoutDashboard,
  dashboard: LayoutDashboard,
  file: FileText,
  'file-copy': Files,
  folder: Folder,
  home: House,
  knowledge: BookOpen,
  layers: Layers,
  menu: ListTree,
  monitor: LayoutDashboard,
  project: Building2,
  robot: Cpu,
  role: ShieldCheck,
  setting: Settings,
  settings: Settings,
  system: Settings,
  'system-setting': Settings2,
  user: Users,
  users: Users,
  usergroup: Users,
  architecture: Building2,
  ai: Cpu,
})

/** 菜单管理里可选的新图标（`lucide:Name` 写法），按语义排序 */
const CATALOG: readonly (MenuIconOption & { icon: LucideIcon })[] = [
  { icon: LayoutDashboard, keywords: ['home', 'dashboard'], label: '工作台', value: 'lucide:LayoutDashboard' },
  { icon: House, keywords: ['home'], label: '首页', value: 'lucide:House' },
  { icon: Building2, keywords: ['project', 'building'], label: '项目', value: 'lucide:Building2' },
  { icon: Package, keywords: ['product'], label: '产品', value: 'lucide:Package' },
  { icon: Boxes, keywords: ['product', 'model'], label: '产品库', value: 'lucide:Boxes' },
  { icon: Calculator, keywords: ['thermal', 'calc'], label: '计算', value: 'lucide:Calculator' },
  { icon: GitCompare, keywords: ['compare'], label: '对比', value: 'lucide:GitCompare' },
  { icon: Layers, keywords: ['construction'], label: '构造', value: 'lucide:Layers' },
  { icon: SquareStack, keywords: ['scheme', 'construction'], label: '方案', value: 'lucide:SquareStack' },
  { icon: Blocks, keywords: ['system', 'construction'], label: '体系', value: 'lucide:Blocks' },
  { icon: Database, keywords: ['material', 'data'], label: '数据', value: 'lucide:Database' },
  { icon: Ruler, keywords: ['parameter', 'rule'], label: '参数', value: 'lucide:Ruler' },
  { icon: MapPin, keywords: ['node', 'drawing'], label: '节点', value: 'lucide:MapPin' },
  { icon: BookOpen, keywords: ['knowledge', 'book'], label: '知识', value: 'lucide:BookOpen' },
  { icon: Library, keywords: ['library', 'book'], label: '文库', value: 'lucide:Library' },
  { icon: BookMarked, keywords: ['dict', 'bookmark'], label: '字典', value: 'lucide:BookMarked' },
  { icon: ScrollText, keywords: ['standard', 'document'], label: '标准', value: 'lucide:ScrollText' },
  { icon: FileText, keywords: ['document', 'file'], label: '文档', value: 'lucide:FileText' },
  { icon: Files, keywords: ['document', 'file'], label: '文档集', value: 'lucide:Files' },
  { icon: FileStack, keywords: ['template', 'file'], label: '模板', value: 'lucide:FileStack' },
  { icon: FileCheck, keywords: ['report', 'check'], label: '报告', value: 'lucide:FileCheck' },
  { icon: Tags, keywords: ['category', 'tag'], label: '分类', value: 'lucide:Tags' },
  { icon: ChartColumn, keywords: ['chart', 'indicator'], label: '指标', value: 'lucide:ChartColumn' },
  { icon: ChartPie, keywords: ['chart', 'analytics'], label: '分析', value: 'lucide:ChartPie' },
  { icon: History, keywords: ['history', 'version'], label: '历史', value: 'lucide:History' },
  { icon: ArrowLeftRight, keywords: ['replace', 'compare'], label: '替代', value: 'lucide:ArrowLeftRight' },
  { icon: ListChecks, keywords: ['rule', 'limit'], label: '规则', value: 'lucide:ListChecks' },
  { icon: ClipboardCheck, keywords: ['review', 'check'], label: '审核', value: 'lucide:ClipboardCheck' },
  { icon: Globe, keywords: ['site', 'web'], label: '站点', value: 'lucide:Globe' },
  { icon: CloudDownload, keywords: ['collect', 'crawler'], label: '采集', value: 'lucide:CloudDownload' },
  { icon: Search, keywords: ['search', 'test'], label: '检索', value: 'lucide:Search' },
  { icon: Bug, keywords: ['debug', 'error'], label: '异常', value: 'lucide:Bug' },
  { icon: Wrench, keywords: ['debug', 'tool'], label: '调试', value: 'lucide:Wrench' },
  { icon: Sparkles, keywords: ['ai', 'prompt'], label: 'AI', value: 'lucide:Sparkles' },
  { icon: Cpu, keywords: ['ai', 'model'], label: 'AI 配置', value: 'lucide:Cpu' },
  { icon: Server, keywords: ['provider', 'server'], label: '服务商', value: 'lucide:Server' },
  { icon: Workflow, keywords: ['scene', 'workflow'], label: '场景', value: 'lucide:Workflow' },
  { icon: MessagesSquare, keywords: ['conversation', 'chat'], label: '会话', value: 'lucide:MessagesSquare' },
  { icon: ThumbsUp, keywords: ['feedback', 'like'], label: '反馈', value: 'lucide:ThumbsUp' },
  { icon: Terminal, keywords: ['debug', 'terminal'], label: '终端', value: 'lucide:Terminal' },
  { icon: ShieldCheck, keywords: ['role', 'permission'], label: '权限', value: 'lucide:ShieldCheck' },
  { icon: KeyRound, keywords: ['password', 'key'], label: '密钥', value: 'lucide:KeyRound' },
  { icon: Users, keywords: ['user', 'member'], label: '用户', value: 'lucide:Users' },
  { icon: Network, keywords: ['dept', 'org'], label: '组织', value: 'lucide:Network' },
  { icon: Briefcase, keywords: ['post', 'job'], label: '岗位', value: 'lucide:Briefcase' },
  { icon: ListTree, keywords: ['menu', 'tree'], label: '菜单', value: 'lucide:ListTree' },
  { icon: FolderTree, keywords: ['tree', 'category'], label: '树形分类', value: 'lucide:FolderTree' },
  { icon: Folder, keywords: ['folder', 'directory'], label: '目录', value: 'lucide:Folder' },
  { icon: Award, keywords: ['certificate', 'honor'], label: '资质', value: 'lucide:Award' },
  { icon: Settings2, keywords: ['setting', 'config'], label: '设置', value: 'lucide:Settings2' },
  { icon: SlidersHorizontal, keywords: ['advanced', 'setting'], label: '高级设置', value: 'lucide:SlidersHorizontal' },
  { icon: Settings, keywords: ['system', 'setting'], label: '系统', value: 'lucide:Settings' },
]

/** `lucide:Name` → 组件 */
const LUCIDE_BY_NAME: Readonly<Record<string, LucideIcon>> = Object.freeze(
  Object.fromEntries(CATALOG.map((item) => [item.value.slice('lucide:'.length), item.icon]))
)

/**
 * 路由路径 → 图标。后端叶子菜单不配图标，靠这张表保证每项都有语义图标；
 * 新增页面时在这里补一行即可，未登记的路径回退占位图标。
 */
const PATH_ICON_MAP: Readonly<Record<string, LucideIcon>> = Object.freeze({
  '/': LayoutDashboard,
  '/project': Building2,
  '/products': Package,
  '/products/manage': Boxes,
  '/products/compare': GitCompare,
  '/products/catalog': Package,
  '/products/materials': Database,
  '/products/construction': Layers,
  '/products/thermal': Ruler,
  '/products/nodes': MapPin,
  '/products/comparison': GitCompare,
  '/products/series': Boxes,
  '/products/specs': Ruler,
  '/products/parameters': SlidersHorizontal,
  '/products/attachments': Files,
  '/thermal/calc': Calculator,
  '/thermal/calc-records': History,
  '/thermal/sets': FileStack,
  '/thermal/calc-rules': ListChecks,
  '/thermal/standard-limits': ListChecks,
  '/masterdata/materials': Database,
  '/masterdata/parameter-versions': Ruler,
  '/construction/systems': Blocks,
  '/construction/schemes': SquareStack,
  '/nodes/drawings': MapPin,
  '/comparison/versions': ArrowLeftRight,
  '/knowledge': BookOpen,
  '/knowledge/documents': FileText,
  '/knowledge/standards': ScrollText,
  '/knowledge/public-library': Library,
  '/knowledge/categories': Tags,
  '/knowledge/crawlers': CloudDownload,
  '/knowledge/search-test': Search,
  '/knowledge/search-test/evaluations': ClipboardCheck,
  '/knowledge/parsing-jobs': Bug,
  '/knowledge/debug': Wrench,
  '/knowledge/quality': ClipboardCheck,
  '/standard/documents': ScrollText,
  '/standard/indicators': ChartColumn,
  '/standard/replacements': ArrowLeftRight,
  '/standard/sources': Globe,
  '/collection': CloudDownload,
  '/collection/site': Globe,
  '/library': Library,
  '/library/documents': FileText,
  '/library/categories': Tags,
  '/reports': FileCheck,
  '/reports/center': FileCheck,
  '/reports/settings': Settings2,
  '/reports/templates': FileStack,
  '/review-center/queue': ClipboardCheck,
  '/ai-config': Cpu,
  '/ai-config/providers': Server,
  '/ai-config/models': Boxes,
  '/ai-config/quick-prompts': Sparkles,
  '/ai-config/advanced': SlidersHorizontal,
  '/ai-config/runs': History,
  '/ai-config/business-prompts': ScrollText,
  '/ai-config/scenes': Workflow,
  '/ai-config/prompts': BookMarked,
  '/ai-config/filters': ShieldCheck,
  '/ai-ops': Sparkles,
  '/ai-ops/conversations': MessagesSquare,
  '/ai-ops/usage': ChartColumn,
  '/ai-ops/feedbacks': ThumbsUp,
  '/ai-ops/debug': Terminal,
  '/system': Settings,
  '/system/user': Users,
  '/system/role': ShieldCheck,
  '/system/menu': ListTree,
  '/system/dept': Network,
  '/system/post': Briefcase,
  '/system/dict': BookMarked,
  '/system/files': Files,
  '/system/enterprise': Building2,
  '/system/advanced': SlidersHorizontal,
  '/content/profile': Building2,
  '/content/certificates': Award,
  '/monitor/audit': ScrollText,
  '/monitor/online': Globe,
})

/** 菜单管理图标选择器的数据源 */
export const MENU_ICON_OPTIONS: readonly MenuIconOption[] = Object.freeze(
  CATALOG.map(({ keywords, label, value }) => ({ keywords, label, value }))
)

function normalizePath(path: string | null | undefined): string {
  if (!path) {
    return ''
  }
  const [withoutQuery] = path.split(/[?#]/)
  const trimmed = (withoutQuery ?? '').replace(/\/+$/, '')
  return trimmed === '' ? '/' : trimmed
}

/** 旧值规范化：`app` → `tdesign:app`，`lucide:Users` 原样保留 */
export function canonicalizeMenuIcon(value: string | null | undefined): string | null {
  const raw = value?.trim() ?? ''
  if (!raw) {
    return null
  }
  if (raw.toLowerCase().startsWith('lucide:')) {
    const name = raw.slice('lucide:'.length)
    return Object.prototype.hasOwnProperty.call(LUCIDE_BY_NAME, name)
      ? `lucide:${name}`
      : null
  }
  if (raw.includes(':')) {
    return raw
  }
  return Object.prototype.hasOwnProperty.call(STEM_ICON_MAP, raw.toLowerCase())
    ? `tdesign:${raw.toLowerCase()}`
    : null
}

export function isKnownMenuIcon(value: string | null | undefined): boolean {
  return canonicalizeMenuIcon(value) !== null
}

export function searchMenuIcons(keyword: string): readonly MenuIconOption[] {
  const target = keyword.trim().toLocaleLowerCase()
  if (!target) {
    return MENU_ICON_OPTIONS
  }
  return MENU_ICON_OPTIONS.filter(
    (option) =>
      option.label.toLocaleLowerCase().includes(target) ||
      option.value.toLocaleLowerCase().includes(target) ||
      option.keywords.some((word) => word.includes(target))
  )
}

export function resolveMenuIcon(
  icon: string | null | undefined,
  path?: string | null,
  fallback: LucideIcon = Circle
): LucideIcon {
  const raw = icon?.trim() ?? ''
  if (raw) {
    if (raw.toLowerCase().startsWith('lucide:')) {
      const found = LUCIDE_BY_NAME[raw.slice('lucide:'.length)]
      if (found) {
        return found
      }
    }
    const stem = raw.includes(':') ? raw.slice(raw.lastIndexOf(':') + 1) : raw
    const legacy = STEM_ICON_MAP[stem.toLowerCase()]
    if (legacy) {
      return legacy
    }
  }
  const byPath = PATH_ICON_MAP[normalizePath(path)]
  return byPath ?? fallback
}
