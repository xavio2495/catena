import { connector } from './probe/resolver.js';
import { sampleDrawings } from './probe/sample.js';

export const onConnectionChange = (request) => connector.onConnectionChange(request, sampleDrawings());
export { handler as probe } from './probe/resolver.js';
export { validate as validateTransition } from './probe/validator.js';
