import { z } from 'zod'

import { providerSnapshotSchema, usageHistoryGroupDetailSchema } from '#src/main/business/schema/mobile-api-schema'
import { type ProviderSnapshot } from '#src/shared/business/model/usage-model'

const remoteProvidersSchema = z.array(z.unknown()).transform((rawProviders) => {
  return rawProviders.reduce<ProviderSnapshot[]>((providers, rawProvider) => {
    const parsedProvider = providerSnapshotSchema.safeParse(rawProvider)

    if (parsedProvider.success) {
      return [...providers, parsedProvider.data]
    }

    return providers
  }, [])
})
const remoteUsageSchema = z.object({
  providers: remoteProvidersSchema,
})

export const remoteServerStateResponseSchema = z.object({
  usage: remoteUsageSchema,
})

export const remoteServerHealthResponseSchema = z.object({
  appVersion: z.string(),
  ok: z.literal(true),
})

// The remote desktop serves history from the same model this desktop records, so the plain
// schema is reused as is: unlike a state snapshot there is nothing to tolerate in one group.
export const remoteServerHistoryResponseSchema = usageHistoryGroupDetailSchema

export const remoteServerUsageMessageSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('state'), usage: remoteUsageSchema }),
  z.object({ type: z.literal('usage-snapshot'), usage: remoteUsageSchema }),
])
