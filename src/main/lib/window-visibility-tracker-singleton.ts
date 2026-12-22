import { singletonPattern } from '@beecode/msh-util'

type WindowVisibilityListener = (params: { isVisible: boolean }) => void

export class _WindowVisibilityTracker {
  protected _isRendererVisible = true
  protected _isShown = false
  protected _listeners: WindowVisibilityListener[] = []

  getIsVisible(): boolean {
    return this._isShown && this._isRendererVisible
  }

  setIsRendererVisible(params: { isVisible: boolean }): void {
    const { isVisible } = params

    if (isVisible === this._isRendererVisible) {
      return
    }

    const previousIsVisible = this.getIsVisible()
    this._isRendererVisible = isVisible
    this._notifyListeners({ previousIsVisible })
  }

  setIsShown(params: { isShown: boolean }): void {
    const { isShown } = params

    if (isShown === this._isShown) {
      return
    }

    const previousIsVisible = this.getIsVisible()
    this._isShown = isShown
    this._notifyListeners({ previousIsVisible })
  }

  subscribe(params: { listener: WindowVisibilityListener }): () => void {
    const { listener } = params
    this._listeners = [...this._listeners, listener]

    return () => {
      this._listeners = this._listeners.filter((candidate) => {
        return candidate !== listener
      })
    }
  }

  protected _notifyListeners(params: { previousIsVisible: boolean }): void {
    const { previousIsVisible } = params
    const isVisible = this.getIsVisible()

    if (isVisible === previousIsVisible) {
      return
    }

    this._listeners.forEach((listener) => {
      listener({ isVisible })
    })
  }
}

export const windowVisibilityTrackerSingleton = singletonPattern((): _WindowVisibilityTracker => {
  return new _WindowVisibilityTracker()
})
