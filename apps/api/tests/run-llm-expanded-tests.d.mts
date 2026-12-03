export interface ExpandedTestGroup {
 name:string;
 kind:'controlled_native'|'owned_loopback_sql';
 loader:string;
 files:string[];
 script?:string;
}
export function expandedTestPlan(options?:{sql?:boolean}):ExpandedTestGroup[];
export function createExpandedTestEnvironment(source?:NodeJS.ProcessEnv):NodeJS.ProcessEnv;
export function runExpandedTests(options?:{sql?:boolean}):number;
