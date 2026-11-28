import catalog from '../data/roster.json' with { type: 'json' };

export const { repo, commit, fighters: fighterRoster, candidates } = catalog;
export const roster = [...fighterRoster, ...candidates];
export const byRosterId = new Map(roster.map((entry) => [entry.id, entry]));

export function modelSource(entry) {
  if (entry.revision === 'game') return `game/public/assets/characters/${entry.id}.glb`;
  if (entry.revision === 'r05') return `assets/prototype-intake/named-character-creature-v01/${entry.relativePath}`;
  const directory = entry.revision === 'r08' ? 'roster-r08/glb' : 'roster-r07';
  return `assets/production/reviews/${directory}/${entry.id}.glb`;
}

export function referenceSource(ref) {
  if (ref.startsWith('assets/')) return ref;
  return `assets/references/${ref}/original.png`;
}

export const githubSource = (path) => `https://github.com/${repo}/blob/${commit}/${path}`;
export const rawSource = (path) => `https://raw.githubusercontent.com/${repo}/${commit}/${path}`;
export const modelURL = (id) => `${import.meta.env.BASE_URL}models/${id}.glb`;
