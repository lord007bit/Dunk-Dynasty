import re

m = open('packages/server/src/net/manager.ts').read()

old = """export class NetManager {
  rooms = new Map<string, Room>();"""
assert old in m, 'class anchor'
m = m.replace(old, """export class NetManager {
  rooms = new Map<string, Room>();
  /** Phase 6: server-side match recording (profiles persistence) */
  onMatchEnd: ((end: MatchEndInfo) => void) | null = null;""")

old = "export class NetManager {"
assert old in m, 'import anchor'
m = m.replace(old, """import type { MatchEndInfo } from '../profiles';

export class NetManager {""", 1)

old = "hooks: { onClosed: (id) => this.closeRoom(id) }"
n = m.count(old)
assert n == 4, f'expected 4 hook sites, found {n}'
m = m.replace(old, "hooks: { onClosed: (id) => this.closeRoom(id), onMatchEnd: (end) => this.onMatchEnd?.(end) }")

open('packages/server/src/net/manager.ts', 'w').write(m)
print('manager wired: class + import + 4 hook sites')
