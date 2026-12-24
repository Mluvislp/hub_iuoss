import type { Dictionary } from '../translate';
import common from './common';
import events from './events';
import graduation from './graduation';
import healthCheck from './health-check';
import insurance from './insurance';
import profile from './profile';
import requests from './requests';
import server from './server';
import tickets from './tickets';
import tuition from './tuition';

/** Câu tiếng Việt trong code → tiếng Anh. Thiếu câu nào thì câu đó hiện tiếng Việt. Soát: `npm run i18n:check`. */
const dictionary: Dictionary = {
  ...server, ...common, ...events, ...graduation, ...healthCheck, ...insurance, ...profile, ...requests, ...tickets, ...tuition,
};

export { serverPatterns } from './server';
export default dictionary;
