import { createTeamHandler } from '../../lib/team.mjs';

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

export default async function teamApi(req, res) {
  await handler(req, res);
}
