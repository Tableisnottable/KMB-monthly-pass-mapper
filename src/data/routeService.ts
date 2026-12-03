export function routeServiceKey(operator: string, number: string, mode: string, id: string) {
  return JSON.stringify([operator, number.toUpperCase(), mode, mode === 'BUS' ? '' : id]);
}

export function isSpecialBusPattern(operator: string, routeId: string, patternId: string) {
  return patternId.startsWith('lwb:E32A:') || (operator === 'KMB' && (routeId === '8393' || routeId === '1000715'));
}
