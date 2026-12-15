// Tests talk to fake servers, so the one-request-a-second pace and the back-off pauses are switched off.
import { configureFetch } from '../src/crawler/fetch';

configureFetch({ minGapMs: 0, retryDelays: [0, 0] });
