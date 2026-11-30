import { useMemo } from 'react'

import type { EpicPart, Space } from 'kehikot-module-protocol'
import { useHost, type Host as ProtocolHost } from 'kehikot-module-protocol/client/react'

import { ID } from '../../manifest.ts'

/**
 * What the screen needs from the host: a plain object, so a screen renders in a test without one. `space` is the
 * space the person stands in, or null (no space open, the whole project, an older host).
 */
export interface Host extends Pick<ProtocolHost, 'where' | 'project' | 'projectPath' | 'epic' | 'workingScope'> {
  parts: readonly EpicPart[]
  space: Space | null
}

export function useKehikot(): Host {
  const host = useHost(ID)
  return useMemo(
    () => ({
      where: host.where,
      project: host.project,
      projectPath: host.projectPath,
      epic: host.epic,
      workingScope: host.workingScope,
      parts: host.parts,
      space: host.context?.space ?? null,
    }),
    [host],
  )
}
