import type { ApiEnvelope, UploadIntentBody } from '@/api/types'
import { profileApi } from '@/api/modules/profile'
import { readAssetBytes, resolveUploadMeta, uploadByIntent } from '@/services/files/directUpload'

/** 头像与聊天图片共用图片通道：JPG/PNG、单张 ≤ 5MB。 */
export const AVATAR_MAX_BYTES = 5 * 1024 * 1024

export type AvatarSourceType = 'album' | 'camera'

export class AvatarError extends Error {
  constructor(message: string, public readonly cancelled = false) {
    super(message)
    this.name = 'AvatarError'
  }
}

interface PickedImage {
  name: string
  path: string
  mime?: string
  size?: number
}

function pickImage(source: AvatarSourceType): Promise<PickedImage | null> {
  return new Promise((resolve, reject) => {
    uni.chooseImage({
      count: 1,
      sizeType: ['compressed'],
      sourceType: [source],
      success(result) {
        const paths = Array.isArray(result.tempFilePaths) ? result.tempFilePaths : [result.tempFilePaths]
        const path = paths[0]
        if (!path) {
          resolve(null)
          return
        }
        const rawFiles = (Array.isArray(result.tempFiles) ? result.tempFiles : result.tempFiles ? [result.tempFiles] : []) as Array<{
          name?: string
          type?: string
          size?: number
        }>
        resolve({
          name: rawFiles[0]?.name || path.split('/').pop() || 'avatar.jpg',
          path,
          mime: rawFiles[0]?.type,
          size: rawFiles[0]?.size,
        })
      },
      fail(error) {
        const message = error && typeof error === 'object' && 'errMsg' in error ? String(error.errMsg) : ''
        if (/cancel/i.test(message)) {
          resolve(null)
          return
        }
        reject(new AvatarError('图片选择失败，请稍后重试'))
      },
    })
  })
}

/** 选择图片（相册 / 拍照），用户取消返回 null。 */
export async function chooseAvatarImage(source: AvatarSourceType) {
  return pickImage(source)
}

function resolveImageMime(image: PickedImage): 'image/jpeg' | 'image/png' | null {
  const meta = resolveUploadMeta({ kind: 'image', name: image.name, path: image.path, mime: image.mime })
  if (!meta) {
    return null
  }
  if (meta.mimeType !== 'image/jpeg' && meta.mimeType !== 'image/png') {
    return null
  }
  return meta.mimeType
}

/** 读取本地图片字节：App 原生端没有 getFileSystemManager，需要走 plus.io。 */
function readImageBytes(path: string): Promise<ArrayBuffer> {
  // #ifdef APP-PLUS
  return new Promise<ArrayBuffer>((resolve, reject) => {
    const plusIo = (globalThis as { plus?: { io?: any } }).plus?.io
    if (!plusIo) {
      reject(new Error('读取图片失败'))
      return
    }
    const fail = () => reject(new Error('读取图片失败'))
    plusIo.resolveLocalFileSystemURL(path, (entry: any) => {
      entry.file((file: any) => {
        const reader = new plusIo.FileReader()
        reader.onloadend = (event: any) => {
          const result = String(event?.target?.result || '')
          const base64 = result.slice(result.indexOf(',') + 1)
          try {
            resolve(uni.base64ToArrayBuffer(base64))
          }
          catch (error) {
            reject(error instanceof Error ? error : new Error('读取图片失败'))
          }
        }
        reader.onerror = fail
        reader.readAsDataURL(file)
      }, fail)
    }, fail)
  })
  // #endif
  // #ifndef APP-PLUS
  return readAssetBytes({ kind: 'image', name: path.split('/').pop() || 'avatar.jpg', path })
  // #endif
}

/** 上传头像到对象存储，返回 files.id；随后交给 PATCH /client/profile/basic 绑定。 */
export async function uploadAvatarImage(image: PickedImage) {
  const mimeType = resolveImageMime(image)
  if (!mimeType) {
    throw new AvatarError('头像仅支持 JPG、PNG 图片')
  }

  const bytes = await readImageBytes(image.path)
  if (bytes.byteLength > AVATAR_MAX_BYTES) {
    throw new AvatarError(`头像不能超过 ${Math.floor(AVATAR_MAX_BYTES / 1024 / 1024)} MB`)
  }

  const body: UploadIntentBody = {
    purpose: 'CHAT_IMAGE',
    fileName: mimeType === 'image/png' ? 'avatar.png' : 'avatar.jpg',
    mimeType,
    sizeBytes: bytes.byteLength,
  }
  return uploadByIntent(body, bytes)
}

/** 上传并保存头像，返回后端签名的展示地址。 */
export async function saveAvatar(image: PickedImage) {
  const fileId = await uploadAvatarImage(image)
  const response = await profileApi.updateBasic({ avatarFileId: fileId }).send() as ApiEnvelope<{
    displayName: string
    avatarFileId: string | null
    avatarUrl: string | null
  }>
  return response.data
}

export function avatarErrorMessage(error: unknown) {
  if (error instanceof AvatarError) {
    return error.message
  }
  const errMsg = error && typeof error === 'object' && 'message' in error ? String(error.message) : ''
  return /仅支持|不能超过/.test(errMsg) ? errMsg : ''
}
