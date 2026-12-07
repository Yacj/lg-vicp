export type UserStatsDays = 7 | 30

export interface UserStatsDailyPoint {
  date: string
  newUsers: number
  logins: number
}

export interface UserStats {
  days: UserStatsDays
  newUsers: number
  totalUsers: number
  loginUsers: number
  loginCount: number
  daily: UserStatsDailyPoint[]
}
