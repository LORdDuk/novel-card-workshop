import { handleApiRequest } from '../lib/router.mjs';

export const config = {
  runtime: 'edge'
};

export default async function handler(request) {
  return handleApiRequest(request, process.env);
}
