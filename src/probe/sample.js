import { DEMO_REGISTER } from '../demo/register.js';
import { parseRegister } from '../register/register.js';

const NUMBERS = ['FP-105', 'FP-201', 'FP-202'];

export function sampleDrawings() {
  const { drawings, errors } = parseRegister(DEMO_REGISTER, new Date().toISOString().slice(0, 10));
  if (errors.length) throw new Error('The sample register did not parse');
  return drawings.filter((d) => NUMBERS.includes(d.number));
}
