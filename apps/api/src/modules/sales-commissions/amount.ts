/** Use integer hundredths of one percent. Round half up exactly once per order. */
export function commission(baseCents:number,rateBps:number){
  if(!Number.isSafeInteger(baseCents)||baseCents<0||baseCents>2147483647||
     !Number.isInteger(rateBps)||rateBps<0||rateBps>10000)throw new RangeError("invalid_commission");
  return Math.floor((baseCents*rateBps+5000)/10000);
}