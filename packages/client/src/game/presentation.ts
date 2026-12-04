export function scoreLabel(score: readonly number[], seat: 0 | 1, opponent: 'AI' | 'OPP', watching: boolean): string {
  return `${watching ? 'AI 1' : 'YOU'} ${score[seat]} — ${score[1 - seat]} ${opponent}`;
}

export function resultLabel(winner: number | null, seat: 0 | 1, opponent: 'AI' | 'OPP', watching: boolean): string {
  if (winner === null) return 'DRAW';
  if (watching) return `AI ${winner + 1} WINS`;
  if (winner === seat) return 'YOU WIN';
  return opponent === 'AI' ? 'AI WINS' : 'OPPONENT WINS';
}
