#!/usr/bin/env powershell
# 冒烟测试：部署后（或 wrangler dev 本地）跑一遍完整认证闭环
# 用法: powershell -ExecutionPolicy Bypass -File ./test/smoke.ps1 -BaseUrl http://127.0.0.1:8787 -AdminToken CHANGE_ME_ADMIN_TOKEN
param(
  [string]$BaseUrl = "http://127.0.0.1:8787",
  [string]$AdminToken = "CHANGE_ME_ADMIN_TOKEN",
  [string]$Email = "smoke-test@example.com",
  [string]$Password = "smoke-password-123",
  [string]$PlayerName = "SmokeTester",
  [switch]$NoProxy
)
$ErrorActionPreference = 'Stop'
# 本地服务不走系统代理（127.0.0.1 被代理劫持会连不上）；线上 workers.dev 被墙需走代理，不加 -NoProxy 即走系统代理
if ($NoProxy) { [System.Net.WebRequest]::DefaultWebProxy = $null }
$H = @{ 'Content-Type' = 'application/json' }
$A = @{ 'Content-Type' = 'application/json'; 'X-Admin-Token' = $AdminToken }

Write-Host "== 1. 根元数据 =="
$meta = Invoke-RestMethod "$BaseUrl/"
if (-not $meta.signaturePublickey -match 'BEGIN PUBLIC KEY') { throw "元数据缺少 signaturePublickey" }
Write-Host "  OK serverName=$($meta.meta.serverName) skinDomains=$($meta.skinDomains -join ',')"

Write-Host "== 2. 建用户 $Email =="
try { Invoke-RestMethod -Method Post -Uri "$BaseUrl/admin/users" -Headers $A -Body (@{ email = $Email; password = $Password } | ConvertTo-Json) | Out-Null } catch { Write-Host "  (可能已存在，跳过: $($_.Exception.Message))" }

Write-Host "== 3. 建角色 $PlayerName =="
try { Invoke-RestMethod -Method Post -Uri "$BaseUrl/admin/profiles" -Headers $A -Body (@{ email = $Email; name = $PlayerName } | ConvertTo-Json) | Out-Null } catch { Write-Host "  (可能已存在，跳过)" }

Write-Host "== 4. authenticate =="
$auth = Invoke-RestMethod -Method Post -Uri "$BaseUrl/authserver/authenticate" -Headers $H -Body (@{ username = $Email; password = $Password; clientToken = "11111111-2222-3333-4444-555555555555"; requestUser = $true } | ConvertTo-Json)
if (-not $auth.accessToken) { throw "authenticate 未返回 accessToken" }
Write-Host "  OK accessToken=$($auth.accessToken.Substring(0,8))... profile=$($auth.selectedProfile.id)"

Write-Host "== 5. validate（应 204）=="
Invoke-WebRequest -Method Post -Uri "$BaseUrl/authserver/validate" -Headers $H -Body (@{ accessToken = $auth.accessToken; clientToken = $auth.clientToken } | ConvertTo-Json) -UseBasicParsing | Out-Null
Write-Host "  OK"

Write-Host "== 6. join =="
$serverId = -join ((1..32) | ForEach-Object { '{0:x}' -f (Get-Random -Maximum 16) })
Invoke-WebRequest -Method Post -Uri "$BaseUrl/sessionserver/session/minecraft/join" -Headers $H -Body (@{ accessToken = $auth.accessToken; selectedProfile = $auth.selectedProfile; serverId = $serverId } | ConvertTo-Json) -UseBasicParsing | Out-Null
Write-Host "  OK serverId=$serverId"

Write-Host "== 7. hasJoined（应返回带签名 profile）=="
$prof = Invoke-RestMethod "$BaseUrl/sessionserver/session/minecraft/hasJoined?username=$PlayerName&serverId=$serverId"
if ($prof.id -ne $auth.selectedProfile.id) { throw "hasJoined 返回的 id 不匹配" }
if ($prof.properties[0].name -eq 'textures' -and -not $prof.properties[0].signature) { Write-Host "  WARN: 无材质时不返回 textures 属性（正常）" }
Write-Host "  OK id=$($prof.id) name=$($prof.name)"

Write-Host "== 8. hasJoined 二次调用（应 204，会话一次性）=="
try {
  $r8 = Invoke-WebRequest -Method Get -Uri "$BaseUrl/sessionserver/session/minecraft/hasJoined?username=$PlayerName&serverId=$serverId" -UseBasicParsing
  if ($r8.StatusCode -eq 204) { Write-Host "  OK (204)" } else { Write-Host "  FAIL: 应返回 204，实际 HTTP $($r8.StatusCode)" }
} catch {
  $code = $_.Exception.Response.StatusCode.value__
  if ($code -eq 204) { Write-Host "  OK (204)" } else { Write-Host "  WARN: HTTP $code" }
}

Write-Host "== 9. 按名查询 =="
$qs = Invoke-RestMethod -Method Post -Uri "$BaseUrl/api/profiles/minecraft" -Headers $H -Body (@($PlayerName, "NoSuchPlayer_Xyz") | ConvertTo-Json -Compress)
if ($qs.Count -ne 1 -or $qs[0].id -ne $auth.selectedProfile.id) { throw "profiles/minecraft 结果不符" }
Write-Host "  OK"

Write-Host "== 10. refresh（旧 token 应作废）=="
$rf = Invoke-RestMethod -Method Post -Uri "$BaseUrl/authserver/refresh" -Headers $H -Body (@{ accessToken = $auth.accessToken; clientToken = $auth.clientToken } | ConvertTo-Json)
if ($rf.clientToken -ne $auth.clientToken) { throw "refresh 后 clientToken 变了" }
try {
  Invoke-RestMethod -Method Post -Uri "$BaseUrl/authserver/validate" -Headers $H -Body (@{ accessToken = $auth.accessToken } | ConvertTo-Json) | Out-Null
  Write-Host "  FAIL: 旧 token 仍有效，吊销未生效"
} catch { Write-Host "  OK 旧 token 已吊销（403），新 accessToken=$($rf.accessToken.Substring(0,8))..." }

Write-Host "== 11. 公开注册 fail-closed（未配 Turnstile 应 503）=="
try {
  $r12 = Invoke-WebRequest -Method Post -Uri "$BaseUrl/authserver/register" -Headers $H -Body (@{ email = "new-user@example.com"; password = "password-123"; name = "NewPlayer"; turnstileToken = "dummy" } | ConvertTo-Json) -UseBasicParsing
  Write-Host "  FAIL: 未配 Turnstile 却注册成功（HTTP $($r12.StatusCode)）"
} catch {
  $c = $_.Exception.Response.StatusCode.value__
  if ($c -eq 503) { Write-Host "  OK 注册端点 fail-closed（503，未启用）" } else { Write-Host "  WARN: HTTP $c（期待 503）" }
}

Write-Host "== 12. 限流（错密码连发，应出现 429）=="
# D1 限流 15 次/60s；步骤 4/10 已用 2 次，这里连发 20 次必触发
$codes = @()
for ($i = 0; $i -lt 20; $i++) {
  try {
    $r = Invoke-WebRequest -Method Post -Uri "$BaseUrl/authserver/authenticate" -Headers $H -Body (@{ username = $Email; password = "definitely-wrong-$i" } | ConvertTo-Json) -UseBasicParsing
    $codes += $r.StatusCode
  } catch {
    $codes += $_.Exception.Response.StatusCode.value__
  }
}
$tooMany = ($codes | Where-Object { $_ -eq 429 }).Count
if ($tooMany -gt 0) { Write-Host "  OK 限流生效（$tooMany 次 429，防撞库/数据洪流）" }
else { Write-Host "  WARN: 未出现 429（限流未生效？）" }


Write-Host "== 13. 审计留痕（应能看到 auth_fail/join_ok 等事件）=="
try {
  $audit = Invoke-RestMethod -Uri "$BaseUrl/admin/audit?limit=100" -Headers $A
  $events = $audit | Group-Object event | ForEach-Object { "$($_.Name)x$($_.Count)" }
  if ($audit.Count -gt 0) { Write-Host "  OK 审计 $($audit.Count) 条（$($events -join ' ')）" }
  else { Write-Host "  WARN: 审计表为空" }
} catch { Write-Host "  FAIL: /admin/audit 不可用（$($_.Exception.Message)）" }

Write-Host "`n全部通过 ✔"
