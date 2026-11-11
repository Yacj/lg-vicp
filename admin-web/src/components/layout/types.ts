import { type LinkProps } from '@tanstack/react-router'

type User = {
  name: string
  email: string
  avatar: string
}

type Team = {
  name: string
  logo: React.ElementType
  plan: string
}

type BaseNavItem = {
  title: string
  badge?: string
  icon?: React.ElementType
  /** 页面尚未迁移：置灰不可点击，避免点了掉进 404 */
  disabled?: boolean
}

type NavLink = BaseNavItem & {
  url: LinkProps['to'] | (string & {})
  /** 后端外链菜单，渲染为 <a target="_blank"> */
  external?: boolean
  items?: never
}

/** 目录可以继续嵌套（知识中心 → 标准规范 → 标准文件） */
type NavCollapsible = BaseNavItem & {
  items: NavItem[]
  url?: never
}

type NavItem = NavCollapsible | NavLink

type NavGroup = {
  title: string
  items: NavItem[]
}

type SidebarData = {
  user: User
  teams: Team[]
  navGroups: NavGroup[]
}

export type { SidebarData, NavGroup, NavItem, NavCollapsible, NavLink }
