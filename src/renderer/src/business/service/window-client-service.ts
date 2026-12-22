export const windowClientService = {
  setRendererVisibility: (params: { isVisible: boolean }): Promise<void> => {
    return window.usageApi.setWindowRendererVisibility(params).catch(() => {
      return undefined
    })
  },
}
