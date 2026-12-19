import type { PureIslandApi } from './index'

declare global {
  interface Window {
    readonly pureIsland: PureIslandApi
  }
}

export {}
