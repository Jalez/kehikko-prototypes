/** What the server says to its page, and the page's acts. Types only: the page imports this and no server code. */
export interface VersionView {
  n: number
  title: string
  note: string
  bytes: number
  at: string
  /** The caller's own word for itself. */
  agent: string | null
  kehikko: string | null
  /** The host knows which conversation it came from. */
  placed: boolean
  from: string | null
  copy: 'kept' | 'missing' | 'changed'
}

export interface PrototypeView {
  id: string
  title: string
  space: { id: string; name: string }[] | null
  updatedAt: string
  /** Newest first. */
  versions: VersionView[]
}

export interface RemovedView {
  id: string
  kind: 'prototype' | 'versions'
  title: string
  at: string
  versions: number
}

export interface GitView {
  wanted: 'out' | 'in' | 'own'
  really: 'out' | 'in' | 'none' | 'unknown'
}

export interface ShelfView {
  prototypes: PrototypeView[]
  unreadable: number
  removed: RemovedView[]
  git: GitView
}

/** What an act answers: what its Undo needs. */
export interface Act {
  trash?: string
  was?: string
  undo?: boolean
}

export type Ask =
  | { op: 'rename'; id: string; from: string; to: string; undo?: boolean }
  | { op: 'remove'; id: string; newest: number }
  | { op: 'remove-older'; id: string; newest: number }
  | { op: 'put-back'; trash: string }
  | { op: 'forget'; trash: string }
  | { op: 'git'; want: 'in' | 'out'; from: 'in' | 'out' | 'own' }
