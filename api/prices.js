import { store } from '../server/storage.js';
import { handle } from '../server/http.js';

export default function handler(req, res) {
  return handle(req, res, 'prices', store);
}
