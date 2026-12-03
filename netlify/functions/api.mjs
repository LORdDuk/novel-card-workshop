import { handleApiRequest } from '../../lib/router.mjs';

export default async function handler(request, context) {
  const env = typeof Netlify !== 'undefined' && Netlify.env ? Netlify.env.toObject() : process.env;
  return handleApiRequest(request, env, { netlifyContext: context });
}
