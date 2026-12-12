export interface Problem {
  type: string
  title: string
  code: string
  status: number
  traceId: string
}
export interface Health {
  apiVersion: "v1"
  status: string
}
export interface Capabilities {
  apiVersion: "v1"
  legacy: boolean
  gzip: boolean
  maxRequests: number
}
