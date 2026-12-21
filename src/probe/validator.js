import { kvs } from '@forge/kvs';
import { validatorVerdict } from './guards.js';
import { VALIDATOR_SNAPSHOT } from './resolver.js';

export const validate = () => validatorVerdict(() => kvs.get(VALIDATOR_SNAPSHOT));
