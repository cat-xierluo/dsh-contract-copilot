/** Contract Copilot browser entry registered through DSH's official sidebar slot. */

import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type { ConnectionHandle } from '@deepseek-ai/dsh-client-connection/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import { makePageCloser, registerPluginPage } from '#dsh-ui-kit/pluginPage.mjs'
import { ContractCopilotClient } from './api.ts'
import { browserLocale, t } from './locale.ts'
import { ContractPanelIcon, WorkbenchPage } from './Workbench.tsx'

/** Client services required by the authenticated workbench entry. */
export const inject = ['slots', 'connection', 'layout']

/** Register one global business panel beside Plugins and Persistent tasks. */
export function apply(ctx: ClientContext): void {
  const connection = ctx.get('connection') as ConnectionHandle
  const client = new ContractCopilotClient(connection)
  const panelId = 'contract-copilot'
  const panelLabel = t(browserLocale(), 'workbench.railLabel')
  const close = makePageCloser(ctx.layout, panelLabel)
  const page = registerPluginPage(ctx, {
    id: panelId,
    key: panelId,
    order: 40,
    label: panelLabel,
    Page: WorkbenchPage,
    Icon: ContractPanelIcon,
    makeProps: () => ({ client, onClose: close }),
  })
  ctx.effect(() => page.dispose)
}
