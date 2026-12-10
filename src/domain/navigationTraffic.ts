import type { TrafficNotice } from '../data/trafficAlerts';
import type { Segment } from '../engine/UpgradedScoringEngine';

const operatorCodes: Record<string, string> = {
  '九巴': 'KMB', KMB: 'KMB', '城巴': 'CTB', CITYBUS: 'CTB',
  '龍運': 'LWB', '龍運巴士': 'LWB', LWB: 'LWB', 'LONG WIN': 'LWB',
  '新大嶼山巴士': 'NLB', NLB: 'NLB',
};
const routeNumber = '[A-Z]{0,3}\\d{1,4}[A-Z]{0,2}(?![A-Z0-9])';
const routeList = new RegExp(`^${routeNumber}(?:(?:\\s*[,，、及和&]\\s*|\\s+and\\s+)${routeNumber})*`, 'i');
const namedService = /(新大嶼山巴士|龍運巴士|龍運|九巴|城巴|隧巴)\s*第\s*|\b(KMB|Citybus|LWB|Long Win|NLB|Cross[- ]Harbour Bus)\s+Route(?:s|\s+Nos?\.?)?\s*[:：]?\s*/gi;
const disruption = /交通(?:繁忙|擠塞|受阻)|封閉|改道|停用|暫停|取消|延誤|受影響|臨時巴士站安排|\b(?:congestion|traffic is busy|closed|diversions?|diverted|suspended|cancelled|delays?|affected bus routes|temporary bus stop arrangement)\b/i;
const cleared = /恢復(?:正常|原有|原來)|現已解封|\b(?:re-opened|reopened|resumed normal|return(?:ed)? to normal)\b/i;

/** Match explicitly named services. TD notices do not consistently identify direction or coordinates. */
export function navigationTrafficNotice(notices: readonly TrafficNotice[], remainingLegs: readonly Segment[], now: number) {
  const buses = remainingLegs.filter(leg => leg.mode === 'BUS');
  if (!buses.length) return undefined;
  return notices.find(notice => {
    const age = now - Date.parse(notice.sourceReferenceAt ?? '');
    const text = (notice.textTc + '\n' + notice.textEn).normalize('NFKC');
    if (notice.category !== 'BUS' || !(age >= -60_000 && age <= 30 * 60_000)
      || !disruption.test(text) || cleared.test(text)) return false;
    for (const match of Array.from(text.matchAll(namedService))) {
      const operator = match[1] ?? match[2];
      const company = operatorCodes[operator.toUpperCase()];
      const joint = /隧巴|cross[- ]harbour bus/i.test(operator);
      const numbers = text.slice(match.index + match[0].length).match(routeList)?.[0]
        .match(new RegExp(routeNumber, 'gi'))?.map(value => value.toUpperCase());
      if (numbers && buses.some(leg => {
        const operators = (leg.networkOperator ?? leg.operator).split('+');
        return !!leg.routeNumber && numbers.includes(leg.routeNumber.toUpperCase()) &&
          (company ? operators.includes(company) : joint && operators.includes('KMB') && operators.includes('CTB'));
      })) return true;
    }
    return false;
  });
}
