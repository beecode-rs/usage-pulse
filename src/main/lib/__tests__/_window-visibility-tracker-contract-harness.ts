// Harness for the combined window visibility tracker. Each scenario drives
// one directly constructed _WindowVisibilityTracker through shown, renderer
// and visibility reports while a subscribed recorder collects the
// notifications, returning the notification sequence and the combined state.

import { _WindowVisibilityTracker } from '#src/main/lib/window-visibility-tracker-singleton'

const createTrackedTracker = (): { notifications: boolean[]; tracker: _WindowVisibilityTracker } => {
  const tracker = new _WindowVisibilityTracker()
  const notifications: boolean[] = []
  tracker.subscribe({
    listener: (params) => {
      notifications.push(params.isVisible)
    },
  })

  return { notifications, tracker }
}

export const windowVisibilityTrackerContractHarness = {
  convergeToVisibleNotifications(): boolean[][] {
    const results: boolean[][] = []

    // Ordering one: the renderer hides, the window restores, then the
    // renderer reports visible: the single notification lands on the last
    // event.
    const first = createTrackedTracker()
    first.tracker.setIsRendererVisible({ isVisible: false })
    first.tracker.setIsShown({ isShown: true })
    first.tracker.setIsRendererVisible({ isVisible: true })
    results.push(first.notifications)

    // Ordering two: the renderer report first, the restore second.
    const second = createTrackedTracker()
    second.tracker.setIsRendererVisible({ isVisible: false })
    second.tracker.setIsRendererVisible({ isVisible: true })
    second.tracker.setIsShown({ isShown: true })
    results.push(second.notifications)

    // Ordering three: only the window was hidden, the renderer stayed
    // visible: the restore alone converges.
    const third = createTrackedTracker()
    third.tracker.setIsShown({ isShown: true })
    results.push(third.notifications)

    // Ordering four: the window is shown and the renderer hidden; the
    // renderer report alone converges (the pre-drive happens before the
    // recorder subscribes).
    const fourthTracker = new _WindowVisibilityTracker()
    fourthTracker.setIsShown({ isShown: true })
    fourthTracker.setIsRendererVisible({ isVisible: false })
    const fourthNotifications: boolean[] = []
    fourthTracker.subscribe({
      listener: (params) => {
        fourthNotifications.push(params.isVisible)
      },
    })
    fourthTracker.setIsRendererVisible({ isVisible: true })
    results.push(fourthNotifications)

    return results
  },

  initialState(): { isVisible: boolean; notifications: boolean[] } {
    const { notifications, tracker } = createTrackedTracker()

    return { isVisible: tracker.getIsVisible(), notifications }
  },

  minimizeRestoreNotifications(): boolean[] {
    const { notifications, tracker } = createTrackedTracker()
    tracker.setIsShown({ isShown: true })
    tracker.setIsShown({ isShown: false })
    tracker.setIsShown({ isShown: true })

    return notifications
  },

  rendererHiddenThenShownNotifications(): boolean[] {
    const { notifications, tracker } = createTrackedTracker()
    tracker.setIsShown({ isShown: true })
    tracker.setIsRendererVisible({ isVisible: false })
    tracker.setIsRendererVisible({ isVisible: true })

    return notifications
  },

  repeatedValueNotifications(): boolean[] {
    const { notifications, tracker } = createTrackedTracker()
    tracker.setIsShown({ isShown: true })
    tracker.setIsShown({ isShown: true })
    tracker.setIsRendererVisible({ isVisible: true })

    return notifications
  },

  shownWithRendererVisibleNotifications(): boolean[] {
    const { notifications, tracker } = createTrackedTracker()
    tracker.setIsShown({ isShown: true })

    return notifications
  },

  twoSubscribersNotifications(): { firstNotifications: boolean[]; secondNotifications: boolean[] } {
    const tracker = new _WindowVisibilityTracker()
    const firstNotifications: boolean[] = []
    const secondNotifications: boolean[] = []
    tracker.subscribe({
      listener: (params) => {
        firstNotifications.push(params.isVisible)
      },
    })
    tracker.subscribe({
      listener: (params) => {
        secondNotifications.push(params.isVisible)
      },
    })
    tracker.setIsShown({ isShown: true })
    tracker.setIsRendererVisible({ isVisible: false })

    return { firstNotifications, secondNotifications }
  },

  unsubscribeStopsNotifications(): { notifications: boolean[] } {
    const tracker = new _WindowVisibilityTracker()
    const notifications: boolean[] = []
    const unsubscribe = tracker.subscribe({
      listener: (params) => {
        notifications.push(params.isVisible)
      },
    })
    tracker.setIsShown({ isShown: true })
    unsubscribe()
    tracker.setIsShown({ isShown: false })

    return { notifications }
  },
}
