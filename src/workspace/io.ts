import fs from 'node:fs';
/** Bound actual bytes read, including files that grow after stat(). */
export function readBounded(file: string, limit: number): Buffer {
  const fd=fs.openSync(file,'r');
  try {
    const stat=fs.fstatSync(fd);
    if(!stat.isFile() || stat.size>limit)throw new Error('FILE_TOO_LARGE_OR_NOT_REGULAR');
    const chunks:Buffer[]=[];let total=0;
    for(;;){const block=Buffer.allocUnsafe(Math.min(65536,limit-total+1));const n=fs.readSync(fd,block,0,block.length,null);if(!n)break;total+=n;if(total>limit)throw new Error('FILE_TOO_LARGE');chunks.push(block.subarray(0,n));}
    return Buffer.concat(chunks,total);
  }finally{fs.closeSync(fd);}
}
