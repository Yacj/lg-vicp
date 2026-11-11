import { request } from '../request'

export const profileApi = {
  getSummary() {
    return request('GET', '/client/profile/summary')
  },

  /** 当前用户所属部门（GET /client/me/departments），个人中心语义 */
  getMyDepartments() {
    return request('GET', '/client/me/departments')
  },

  /** 项目「按部门公开」的候选部门：全部部门，不要求本人属于该部门（GET /client/departments/options） */
  getDepartmentOptions() {
    return request('GET', '/client/departments/options')
  },
}
