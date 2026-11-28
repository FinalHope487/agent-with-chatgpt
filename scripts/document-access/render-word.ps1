$ErrorActionPreference = 'Stop'
[Console]::InputEncoding=[Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
# A kill-on-close job owns only this newly-created Word process, never the user's Word.
Add-Type -TypeDefinition @"
using System;using System.ComponentModel;using System.Runtime.InteropServices;using Microsoft.Win32.SafeHandles;
public sealed class WordJob:IDisposable {
 [StructLayout(LayoutKind.Sequential)]struct Basic {public long a,b;public uint flags;public UIntPtr min,max;public uint active;public UIntPtr affinity;public uint priority,scheduling;}
 [StructLayout(LayoutKind.Sequential)]struct Io {public ulong a,b,c,d,e,f;}
 [StructLayout(LayoutKind.Sequential)]struct Extended {public Basic basic;public Io io;public UIntPtr a,b,c,d;}
 [DllImport("kernel32.dll",SetLastError=true)]static extern SafeFileHandle CreateJobObject(IntPtr a,string b);
 [DllImport("kernel32.dll",SetLastError=true)]static extern bool SetInformationJobObject(SafeFileHandle j,int c,ref Extended e,uint s);
 [DllImport("kernel32.dll",SetLastError=true)]static extern bool AssignProcessToJobObject(SafeFileHandle j,SafeFileHandle p);
 [DllImport("kernel32.dll",SetLastError=true)]static extern SafeFileHandle OpenProcess(uint a,bool b,uint id);
 [DllImport("user32.dll")]public static extern uint GetWindowThreadProcessId(IntPtr w,out uint p);
 SafeFileHandle job;
 public WordJob(uint pid){job=CreateJobObject(IntPtr.Zero,null);if(job.IsInvalid)throw new Win32Exception();var e=new Extended();e.basic.flags=0x2000;if(!SetInformationJobObject(job,9,ref e,(uint)Marshal.SizeOf(e)))throw new Win32Exception();using(var p=OpenProcess(0x101,false,pid)){if(p.IsInvalid||!AssignProcessToJobObject(job,p))throw new Win32Exception();}}
 public void Dispose(){if(job!=null)job.Dispose();}
}
"@
$q=[Console]::ReadLine() | ConvertFrom-Json
$word=$null; $doc=$null; $bootstrap=$null; $job=$null; $save=0; $owned=$false
$existing=@(Get-Process WINWORD -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Id)
try {
 $word=New-Object -ComObject Word.Application
 # Reject a reused visible instance before adding even a blank document.
 if($word.Windows.Count -gt 0) {
  [uint32]$initialPid=0
  [WordJob]::GetWindowThreadProcessId([IntPtr]$word.Windows.Item(1).Hwnd,[ref]$initialPid) | Out-Null
  if($initialPid -eq 0 -or $existing -contains $initialPid) { throw 'WORD_INSTANCE_NOT_ISOLATED' }
 }
 $newProcesses=@(Get-Process WINWORD -ErrorAction SilentlyContinue | Where-Object {$existing -notcontains $_.Id})
 if($newProcesses.Count -ne 1) { throw 'WORD_INSTANCE_NOT_ISOLATED' }
 $bootstrap=$word.Documents.Add()
 [uint32]$wordPid=0
 [WordJob]::GetWindowThreadProcessId([IntPtr]$word.ActiveWindow.Hwnd,[ref]$wordPid) | Out-Null
 if($wordPid -eq 0 -or $existing -contains $wordPid) { throw 'WORD_INSTANCE_NOT_ISOLATED' }
 $owned=$true; $job=[WordJob]::new($wordPid)
 $bootstrap.Close([ref]$save)
 $bootstrap=$null
 $word.Visible=$false; $word.DisplayAlerts=0; $word.AutomationSecurity=3
 $word.Options.UpdateLinksAtOpen=$false
 $doc=$word.Documents.Open([string]$q.source,$false,$true,$false)
 $doc.ExportAsFixedFormat([string]$q.pdf,17)
 [Console]::WriteLine('{"rendered":true}')
} finally {
 try {
  try { if($null -ne $doc) { $doc.Close([ref]$save) } }
  finally {if($null -ne $bootstrap) {$bootstrap.Close([ref]$save)}}
 }
 finally {
  try {if($null -ne $word -and $owned) { $word.Quit([ref]$save) }}
  finally {
   if($null -ne $word) {[Runtime.InteropServices.Marshal]::FinalReleaseComObject($word) | Out-Null}
   if($null -ne $job) {$job.Dispose()}
  }
 }
}
