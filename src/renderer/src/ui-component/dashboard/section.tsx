import { type ReactElement } from 'react'

export const DashboardSection = (props: { children: ReactElement; title: string }): ReactElement => {
  const { children, title } = props

  return (
    <section className="dashboard-section">
      <h2 className="dashboard-section-title">{title}</h2>
      <div className="dashboard-grid">{children}</div>
    </section>
  )
}
