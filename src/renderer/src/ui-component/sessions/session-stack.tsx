import { type ReactElement } from 'react'

import { sessionPresentationService } from '#src/renderer/src/business/service/session-presentation-service'
import { type SessionInfo, type SessionSubagentInfo } from '#src/shared/business/model/session-model'

const resolveDepthClassName = (subagentCount: number): string => {
  if (subagentCount === 1) {
    return 'is-depth-1'
  }

  return 'is-depth-2'
}

const resolveLayerTitle = (params: { session: SessionInfo; subagents: SessionSubagentInfo[] }): string => {
  const { session, subagents } = params
  const countLabel = sessionPresentationService.resolveSubagentCountLabel({ subagents })
  const sessionTitle = sessionPresentationService.resolveSessionTitle({ session })

  return `Expand ${countLabel} for ${sessionTitle}`
}

const resolveStackClassName = (params: { isExpanded: boolean; subagents: SessionSubagentInfo[] }): string => {
  const { isExpanded, subagents } = params

  if (subagents.length === 0) {
    return 'session-stack is-empty'
  }

  const status = sessionPresentationService.resolveSubagentsStatus({ subagents })
  const classNames = ['session-stack', resolveDepthClassName(subagents.length), `is-${status}`]

  if (isExpanded) {
    classNames.push('is-expanded')
  }

  return classNames.join(' ')
}

const renderStackLayer = (params: {
  isExpanded: boolean
  layerClassName: string
  onToggle: () => void
  title: string
}): ReactElement => {
  const { isExpanded, layerClassName, onToggle, title } = params

  return (
    <button
      aria-hidden="true"
      className={layerClassName}
      disabled={isExpanded}
      onClick={onToggle}
      tabIndex={-1}
      title={title}
      type="button"
    />
  )
}

export const SessionsSessionStack = (props: {
  children: ReactElement
  isExpanded: boolean
  onToggle: () => void
  session: SessionInfo
}): ReactElement => {
  const { children, isExpanded, onToggle, session } = props
  const subagents = session.subagents ?? []
  const layerTitle = resolveLayerTitle({ session, subagents })

  return (
    <div className={resolveStackClassName({ isExpanded, subagents })}>
      {subagents.length > 0 &&
        renderStackLayer({
          isExpanded,
          layerClassName: 'session-stack-layer is-layer-1',
          onToggle,
          title: layerTitle,
        })}
      {subagents.length >= 2 &&
        renderStackLayer({
          isExpanded,
          layerClassName: 'session-stack-layer is-layer-2',
          onToggle,
          title: layerTitle,
        })}
      {children}
    </div>
  )
}
