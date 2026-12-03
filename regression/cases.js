'use strict';

function selectCases(cases, args = process.argv.slice(2)) {
  const requested = new Set();
  for (const arg of args) {
    const name = arg.slice('--case='.length);
    if (!arg.startsWith('--case=') || !Object.hasOwn(cases, name)) {
      throw new Error('Unknown argument ' + arg + '. Cases: ' + Object.keys(cases).join(', '));
    }
    requested.add(name);
  }
  return Object.entries(cases).filter(([name]) => !requested.size || requested.has(name));
}

function runCases(cases, args) {
  const selected = selectCases(cases, args);
  for (const [name, run] of selected) {
    try {
      run();
    } catch (error) {
      console.error('Failed case: ' + name);
      throw error;
    }
  }
  return selected.length;
}

module.exports = { runCases, selectCases };
