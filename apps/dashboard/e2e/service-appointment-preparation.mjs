import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';

// These are only the five private-owner cases already selected by the journey
// helper. The two pagination cases retain their original32-admission merchant.
export const BOARD_PREPARATION_CASES=Object.freeze([
  {file:'service-appointments-board.spec.ts',title:'ATEND-11 six persisted states and separate finance share exact canonical IDs/counts in Kanban and list',purpose:'board-local'},
  {file:'service-appointments-board.spec.ts',title:'ATEND-11 period/professional/service/category/status gestures use the same server selector after refresh',purpose:'board-local'},
  {file:'service-appointments-board.spec.ts',title:'ATEND-11 mobile keyboard detail and a real stale command preserve prior version/finance until explicit reload',purpose:'board-local'},
  {file:'service-appointments-navigation.spec.ts',title:'ATEND-12 service navigation, command search, ordinary links, Back and reload preserve authorized history',purpose:'board-navigation-local'},
  {file:'service-appointments-navigation.spec.ts',title:'ATEND-12 mobile navigation and real store switch fence the prior merchant across Back and refresh',purpose:'board-navigation-local'},
].map(Object.freeze));

export function appointmentPreparationCaseKey(file,title,purpose){
  assert.ok(BOARD_PREPARATION_CASES.some(entry=>entry.file===file&&entry.title===title&&entry.purpose===purpose),'owned_board_preparation_case_unknown');
  return createHash('sha256').update(`${file}\0${title}\0${purpose}`).digest('hex');
}

/** Observe real seed responses; never touch quotas or retry a failed request.
 * Waiting occurs once in globalSetup, inside its existing600s limit and before
 * the server exposes cases. Their existing60s deadlines remain unchanged. */
export class AppointmentPreparationQuotaWindow{
  #now;#sleep;#deadline=0;#observed=0;
  constructor({now=Date.now,sleep=delay}={}){this.#now=now;this.#sleep=sleep;}
  observe(response){
    const read=name=>{
      const value=response.headers.get(name);
      assert.ok(typeof value==='string'&&/^[0-9]{1,13}$/.test(value),'owned_preparation_quota_header_invalid');
      const parsed=Number(value);assert.ok(Number.isSafeInteger(parsed),'owned_preparation_quota_header_invalid');return parsed;
    };
    const limit=read('x-ratelimit-limit'),remaining=read('x-ratelimit-remaining'),reset=read('x-ratelimit-reset')*1000;
    assert.ok(limit>0&&remaining<=limit,'owned_preparation_quota_header_invalid');
    // The real worker uses the unchanged60s quota. Its reset header rounds up
    // to a whole second, so at most61s may remain when a response is observed.
    assert.ok(reset-this.#now()<=61000,'owned_preparation_quota_reset_outside_window');
    this.#deadline=Math.max(this.#deadline,reset);this.#observed++;
  }
  async waitForNaturalReset(){
    assert.ok(this.#observed>0,'owned_preparation_quota_responses_missing');
    const began=this.#now(),observed=this.#observed,deadline=this.#deadline;
    const waitMs=Math.max(0,deadline-began);
    assert.ok(waitMs<=61000,'owned_preparation_quota_reset_outside_window');
    if(waitMs>0)await this.#sleep(waitMs);
    assert.equal(this.#observed,observed,'owned_preparation_quota_changed_while_settling');
    assert.ok(this.#now()>=deadline,'owned_preparation_quota_window_not_expired');
    return{observedResponses:observed,waitedMs:this.#now()-began,naturalWindowExpired:true,quotaReset:false,quotaOverride:false,ipOverride:false};
  }
}
