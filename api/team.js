import { createTeamHandler } from '../lib/team.mjs';

const handler = createTeamHandler({
  origin: process.env.STORYFORGE_ORIGIN,
  setupKey: process.env.STORYFORGE_SETUP_KEY,
  tursoUrl: process.env.TURSO_DATABASE_URL,
  tursoAuthToken: process.env.TURSO_AUTH_TOKEN
});

export const config = {
  api: {
    bodyParser: false
  }
};

export function normalizeTeamUrl(rawUrl) {
  const parsed = new URL(rawUrl || '/api/team', 'http://localhost');
  if (parsed.searchParams.has('__team_route')) {
    const route = parsed.searchParams.getAll('__team_route').join('/').replace(/^\/+/, '');
    parsed.searchParams.delete('__team_route');
    const qs = parsed.searchParams.toString();
    return `/api/team/${route}${qs ? '?' + qs : ''}`;
  }
  return rawUrl;
}

export default async function teamApi(req, res) {
  req.url = normalizeTeamUrl(req.url);
  await handler(req, res);
}
