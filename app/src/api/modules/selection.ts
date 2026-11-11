import type { SelectionBuildingType, SelectionPartCode, SelectionTaskPatchBody } from '../selection-types'
import { request } from '../request'

export const selectionApi = {
  get(conversationId: string) {
    return request('GET', '/ai/conversations/{conversationId}/selection-task', { pathParams: { conversationId } })
  },
  start(conversationId: string) {
    return request('POST', '/ai/conversations/{conversationId}/selection-task', { pathParams: { conversationId } })
  },
  patch(conversationId: string, data: SelectionTaskPatchBody) {
    return request('PATCH', '/ai/conversations/{conversationId}/selection-task', { pathParams: { conversationId }, data })
  },
  confirmReport(conversationId: string) {
    return request('POST', '/ai/conversations/{conversationId}/selection-task/reports', { pathParams: { conversationId } })
  },
  setActivePart(conversationId: string, partId: string) {
    return request('POST', '/ai/conversations/{conversationId}/selection-task/active-part', { pathParams: { conversationId }, data: { partId } })
  },
  searchRegions(keyword: string, limit = 20) {
    return request('GET', '/client/masterdata/regions', { params: { keyword, limit } })
  },
  listSystems(applicationPart?: SelectionPartCode) {
    return request('GET', '/client/masterdata/systems', { params: applicationPart ? { applicationPart } : {} })
  },
  standardScope(code: string, buildingType: SelectionBuildingType, applicationPart?: SelectionPartCode) {
    return request('GET', '/client/masterdata/regions/{code}/standard-scope', {
      pathParams: { code },
      params: { buildingType, ...(applicationPart ? { applicationPart } : {}) },
    })
  },
}

export const profileBusinessApi = {
  update(data: { businessIdentity: 'GENERAL' | 'DESIGNER', companyName?: string | null }) {
    return request('PATCH', '/client/profile/business', { data })
  },
}
