import { mobileWsMessageSchema } from '#src/main/business/schema/mobile-api-schema'
import { sortedJsonUtil } from '#src/main/business/service/sessions/__tests__/_sorted-json-util'

export const mobileApiSchemaContractHarness = {
  parseWsMessage: (params: { message: unknown }) => {
    const { message } = params
    const parsed = mobileWsMessageSchema.safeParse(message)

    if (parsed.success) {
      return { data: parsed.data, success: true }
    }

    return { success: false }
  },
  parseWsMessageJson: (params: { message: unknown }) => {
    const { message } = params
    const parsed = mobileWsMessageSchema.safeParse(message)

    if (parsed.success) {
      return { dataJson: sortedJsonUtil.stringify({ value: parsed.data }), success: true }
    }

    return { success: false }
  },
}
