/** Contract Copilot browser entry registered through DSH's official sidebar slot. */

import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type { ConnectionHandle } from '@deepseek-ai/dsh-client-connection/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import { ContractCopilotClient } from './api.ts'
import { browserLocale, t } from './locale.ts'
import { ContractPanelIcon, WorkbenchPage } from './Workbench.tsx'

/** Client services required by the authenticated workbench entry. */
export const inject = ['slots', 'connection', 'layout']

/** Register one global business panel beside Plugins and Persistent tasks. */
export function apply(ctx: ClientContext): void {
  const connection = ctx.get('connection') as ConnectionHandle
  const client = new ContractCopilotClient(connection)
  const layout = ctx.layout
  const panelLabel = t(browserLocale(), 'workbench.railLabel')
  const close = (): void => {
    layout.selectPanel(null)
    requestAnimationFrame(() => {
      const launcher = Array.from(document.querySelectorAll<HTMLButtonElement>('button'))
        .find(button => button.getAttribute('aria-label') === panelLabel)
      launcher?.focus()
    })
  }
  ctx.slots.inject('main', () => ctx.slots.register({
    name: 'main',
    key: 'contract-copilot',
    inject: () => ({ client, onClose: close }),
  }, WorkbenchPage))
  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
    name: 'sidebar.panellist',
    id: 'contract-copilot',
    order: 40,
    label: panelLabel,
  }, ContractPanelIcon))
}
