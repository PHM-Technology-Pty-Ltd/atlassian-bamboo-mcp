/**
 * MSW handlers for Bamboo queue endpoints
 * - GET /queue - Get build queue
 * - GET /deploy/queue - Get deployment queue
 */
import { http, HttpResponse } from 'msw';
import {
  buildQueueWithBuilds,
  deploymentQueueWithDeployments,
} from '../fixtures/queue.fixtures.js';
import { BASE_URL } from '../fixtures/server.fixtures.js';

export const queueHandlers = [
  // GET /rest/api/latest/queue - Get build queue
  http.get(`${BASE_URL}/rest/api/latest/queue`, () => {
    return HttpResponse.json(buildQueueWithBuilds);
  }),

  // Bamboo 6.6.x: GET /rest/api/latest/queue/deployment
  http.get(`${BASE_URL}/rest/api/latest/queue/deployment`, () => {
    return HttpResponse.json(deploymentQueueWithDeployments);
  }),

  // Older client path, kept so a fallback still resolves in mocks
  http.get(`${BASE_URL}/rest/api/latest/deploy/queue`, () => {
    return HttpResponse.json(deploymentQueueWithDeployments);
  }),
];
