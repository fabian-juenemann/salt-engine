import type {DeviceBudget} from './device-budget.js';
export function imagePolicy(budget:DeviceBudget,caps?:{
  threads?:number|null;memoryGiB?:number|null;dataSaver?:boolean;worker?:boolean;
}):{workers:0|1|2;parallel:()=>number};
