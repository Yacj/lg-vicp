import { StrictMode } from 'react'
import ReactDOM from 'react-dom/client'
import { AxiosError } from 'axios'
import {
  QueryCache,
  QueryClient,
  QueryClientProvider,
} from '@tanstack/react-query'
import { RouterProvider, createRouter } from '@tanstack/react-router'
import { HttpRequestError } from '@/types/error'
import { toast } from 'sonner'
import { useAuthStore } from '@/stores/auth-store'
import { useMenuStore } from '@/stores/menu-store'
import { getAppTitle } from '@/lib/env'
import { handleServerError } from '@/lib/handle-server-error'
import { DirectionProvider } from './context/direction-provider'
import { FontProvider } from './context/font-provider'
import { ThemeProvider } from './context/theme-provider'
// Generated Routes
import { routeTree } from './routeTree.gen'
// Styles
import './styles/index.css'

/** 请求层会把错误归一为 HttpRequestError，这里兼容两种来源 */
function getErrorStatus(error: unknown): number | undefined {
  if (error instanceof HttpRequestError) {
    return error.status
  }
  if (error instanceof AxiosError) {
    return error.response?.status
  }
  return undefined
}

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: (failureCount, error) => {
        const status = getErrorStatus(error)
        if (status === 401 || status === 403) {
          return false
        }
        if (failureCount >= 0 && import.meta.env.DEV) return false
        return failureCount <= 3
      },
      refetchOnWindowFocus: import.meta.env.PROD,
      staleTime: 10 * 1000, // 10s
    },
    mutations: {
      onError: (error) => {
        handleServerError(error)
      },
    },
  },
  queryCache: new QueryCache({
    onError: (error) => {
      const status = getErrorStatus(error)
      if (status === 401) {
        toast.error('登录状态已过期，请重新登录')
        useAuthStore.getState().reset()
        useMenuStore.getState().reset()
        const redirect = `${router.history.location.href}`
        router.navigate({ to: '/sign-in', search: { redirect } })
      }
      if (status === 500 && import.meta.env.PROD) {
        toast.error('服务器内部错误')
        router.navigate({ to: '/500' })
      }
    },
  }),
})

// Create a new router instance
const router = createRouter({
  routeTree,
  context: { queryClient },
  defaultPreload: 'intent',
  defaultPreloadStaleTime: 0,
})

// Register the router instance for type safety
declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router
  }
}

// 标签页标题以 VITE_APP_TITLE 为准（index.html 里用 %VITE_APP_TITLE% 占位，
// 环境变量缺失时占位符会原样留下，这里再兜一次底并同步 meta）
const appTitle = getAppTitle()
document.title = appTitle
document.querySelector('meta[name="title"]')?.setAttribute('content', appTitle)

// Render the app
const rootElement = document.getElementById('root')!
if (!rootElement.innerHTML) {
  const root = ReactDOM.createRoot(rootElement)
  root.render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <ThemeProvider>
          <FontProvider>
            <DirectionProvider>
              <RouterProvider router={router} />
            </DirectionProvider>
          </FontProvider>
        </ThemeProvider>
      </QueryClientProvider>
    </StrictMode>
  )
}
