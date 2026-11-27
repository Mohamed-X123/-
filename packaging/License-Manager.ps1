$ErrorActionPreference = 'Stop'

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[System.Windows.Forms.Application]::EnableVisualStyles()

$keyPath = Join-Path $env:LOCALAPPDATA 'RestaurantPOS-Licensing\private-key.xml'
$form = New-Object System.Windows.Forms.Form
$form.Text = 'إدارة تراخيص نظام المطعم'
$form.StartPosition = 'CenterScreen'
$form.Size = New-Object System.Drawing.Size(850, 760)
$form.MinimumSize = New-Object System.Drawing.Size(850, 760)
$form.BackColor = [System.Drawing.Color]::FromArgb(7, 18, 32)
$form.ForeColor = [System.Drawing.Color]::White
$form.Font = New-Object System.Drawing.Font('Segoe UI', 10)
$form.RightToLeft = [System.Windows.Forms.RightToLeft]::Yes
$form.RightToLeftLayout = $true

$title = New-Object System.Windows.Forms.Label
$title.Text = 'إصدار كود تفعيل'
$title.Font = New-Object System.Drawing.Font('Segoe UI', 22, [System.Drawing.FontStyle]::Bold)
$title.ForeColor = [System.Drawing.Color]::FromArgb(255, 177, 64)
$title.TextAlign = 'MiddleCenter'
$title.SetBounds(30, 22, 775, 48)
$form.Controls.Add($title)

$subtitle = New-Object System.Windows.Forms.Label
$subtitle.Text = 'أنشئ ترخيصًا موقّعًا ومخصصًا لجهاز واحد، بمدة جاهزة أو بتاريخ ووقت تختارهما.'
$subtitle.ForeColor = [System.Drawing.Color]::FromArgb(190, 205, 220)
$subtitle.TextAlign = 'MiddleCenter'
$subtitle.SetBounds(100, 75, 490, 34)
$form.Controls.Add($subtitle)

$centralButton = New-Object System.Windows.Forms.Button
$centralButton.Text = 'إدارة مركزية'
$centralButton.Font = New-Object System.Drawing.Font('Segoe UI', 9, [System.Drawing.FontStyle]::Bold)
$centralButton.BackColor = [System.Drawing.Color]::FromArgb(19, 110, 97)
$centralButton.ForeColor = [System.Drawing.Color]::White
$centralButton.FlatStyle = 'Flat'
$centralButton.FlatAppearance.BorderSize = 0
$centralButton.SetBounds(610, 74, 175, 34)
$form.Controls.Add($centralButton)

function Add-FieldLabel([string]$text, [int]$top) {
    $label = New-Object System.Windows.Forms.Label
    $label.Text = $text
    $label.ForeColor = [System.Drawing.Color]::FromArgb(230, 238, 248)
    $label.Font = New-Object System.Drawing.Font('Segoe UI', 10, [System.Drawing.FontStyle]::Bold)
    $label.SetBounds(65, $top, 720, 25)
    $form.Controls.Add($label)
    return $label
}

$machineLabel = Add-FieldLabel 'معرّف الجهاز (64 خانة)' 125
$machineId = New-Object System.Windows.Forms.TextBox
$machineId.Font = New-Object System.Drawing.Font('Consolas', 11)
$machineId.BackColor = [System.Drawing.Color]::FromArgb(13, 30, 49)
$machineId.ForeColor = [System.Drawing.Color]::White
$machineId.BorderStyle = 'FixedSingle'
$machineId.RightToLeft = [System.Windows.Forms.RightToLeft]::No
$machineId.SetBounds(65, 153, 720, 38)
$form.Controls.Add($machineId)

$restaurantLabel = Add-FieldLabel 'كود المطعم أو اسمه المختصر' 207
$restaurantCode = New-Object System.Windows.Forms.TextBox
$restaurantCode.Font = New-Object System.Drawing.Font('Segoe UI', 11)
$restaurantCode.BackColor = [System.Drawing.Color]::FromArgb(13, 30, 49)
$restaurantCode.ForeColor = [System.Drawing.Color]::White
$restaurantCode.BorderStyle = 'FixedSingle'
$restaurantCode.RightToLeft = [System.Windows.Forms.RightToLeft]::No
$restaurantCode.Text = 'R001'
$restaurantCode.SetBounds(65, 235, 720, 38)
$form.Controls.Add($restaurantCode)

$durationLabel = Add-FieldLabel 'مدة الترخيص' 289
$duration = New-Object System.Windows.Forms.ComboBox
$duration.DropDownStyle = 'DropDownList'
$duration.Font = New-Object System.Drawing.Font('Segoe UI', 11)
$duration.BackColor = [System.Drawing.Color]::FromArgb(13, 30, 49)
$duration.ForeColor = [System.Drawing.Color]::White
$duration.Items.AddRange(@(
    'دقيقة واحدة',
    'يوم واحد',
    'يومان',
    'أسبوع',
    'شهر',
    'شهران',
    'سنة',
    'سنتان',
    'تاريخ ووقت مخصص',
    'مدى الحياة'
))
$duration.SelectedIndex = 4
$duration.SetBounds(65, 317, 720, 40)
$form.Controls.Add($duration)

$expiryLabel = Add-FieldLabel 'ينتهي في (حسب توقيت هذا الجهاز)' 373
$expiryPicker = New-Object System.Windows.Forms.DateTimePicker
$expiryPicker.Format = [System.Windows.Forms.DateTimePickerFormat]::Custom
$expiryPicker.CustomFormat = 'yyyy-MM-dd   HH:mm'
$expiryPicker.ShowUpDown = $true
$expiryPicker.Font = New-Object System.Drawing.Font('Segoe UI', 12)
$initialExpiry = [datetime]::Now.AddMinutes(1)
$expiryPicker.Value = $initialExpiry.AddSeconds(-$initialExpiry.Second).AddMilliseconds(-$initialExpiry.Millisecond)
$expiryPicker.SetBounds(65, 401, 720, 42)
$form.Controls.Add($expiryPicker)

$hint = New-Object System.Windows.Forms.Label
$hint.Text = 'لا يحتاج جهاز المطعم إلى إنترنت؛ يعتمد انتهاء الترخيص على ساعة Windows، فتأكد من ضبطها.'
$hint.ForeColor = [System.Drawing.Color]::FromArgb(255, 194, 86)
$hint.TextAlign = 'MiddleCenter'
$hint.SetBounds(60, 456, 730, 34)
$form.Controls.Add($hint)

$issueButton = New-Object System.Windows.Forms.Button
$issueButton.Text = 'إصدار كود التفعيل'
$issueButton.Font = New-Object System.Drawing.Font('Segoe UI', 12, [System.Drawing.FontStyle]::Bold)
$issueButton.BackColor = [System.Drawing.Color]::FromArgb(83, 75, 230)
$issueButton.ForeColor = [System.Drawing.Color]::White
$issueButton.FlatStyle = 'Flat'
$issueButton.FlatAppearance.BorderSize = 0
$issueButton.SetBounds(65, 505, 720, 50)
$form.Controls.Add($issueButton)

$licenseBox = New-Object System.Windows.Forms.TextBox
$licenseBox.Multiline = $true
$licenseBox.ReadOnly = $true
$licenseBox.ScrollBars = 'Vertical'
$licenseBox.Font = New-Object System.Drawing.Font('Consolas', 9)
$licenseBox.BackColor = [System.Drawing.Color]::FromArgb(3, 10, 22)
$licenseBox.ForeColor = [System.Drawing.Color]::FromArgb(211, 224, 240)
$licenseBox.BorderStyle = 'FixedSingle'
$licenseBox.RightToLeft = [System.Windows.Forms.RightToLeft]::No
$licenseBox.SetBounds(65, 570, 720, 78)
$form.Controls.Add($licenseBox)

$copyButton = New-Object System.Windows.Forms.Button
$copyButton.Text = 'نسخ الكود'
$copyButton.Font = New-Object System.Drawing.Font('Segoe UI', 10, [System.Drawing.FontStyle]::Bold)
$copyButton.BackColor = [System.Drawing.Color]::FromArgb(44, 66, 88)
$copyButton.ForeColor = [System.Drawing.Color]::White
$copyButton.FlatStyle = 'Flat'
$copyButton.FlatAppearance.BorderSize = 0
$copyButton.Enabled = $false
$copyButton.SetBounds(65, 665, 720, 42)
$form.Controls.Add($copyButton)

function Show-CentralLicenseManager {
    $centralForm = New-Object System.Windows.Forms.Form
    $centralForm.Text = 'التحكم المركزي في تراخيص الفروع'
    $centralForm.StartPosition = 'CenterParent'
    $centralForm.Size = New-Object System.Drawing.Size(760, 610)
    $centralForm.MinimumSize = New-Object System.Drawing.Size(760, 610)
    $centralForm.BackColor = [System.Drawing.Color]::FromArgb(7, 18, 32)
    $centralForm.ForeColor = [System.Drawing.Color]::White
    $centralForm.Font = New-Object System.Drawing.Font('Segoe UI', 10)
    $centralForm.RightToLeft = [System.Windows.Forms.RightToLeft]::Yes
    $centralForm.RightToLeftLayout = $true

    $centralTitle = New-Object System.Windows.Forms.Label
    $centralTitle.Text = 'التحكم المركزي في التراخيص'
    $centralTitle.Font = New-Object System.Drawing.Font('Segoe UI', 18, [System.Drawing.FontStyle]::Bold)
    $centralTitle.ForeColor = [System.Drawing.Color]::FromArgb(255, 177, 64)
    $centralTitle.TextAlign = 'MiddleCenter'
    $centralTitle.SetBounds(25, 16, 695, 40)
    $centralForm.Controls.Add($centralTitle)

    $centralHint = New-Object System.Windows.Forms.Label
    $centralHint.Text = 'عدّل مدة أو أوقف ترخيص الفرع من هنا؛ الجهاز المتصل يطبق التغيير خلال ثوانٍ دون إدخال كود جديد.'
    $centralHint.ForeColor = [System.Drawing.Color]::FromArgb(190, 205, 220)
    $centralHint.TextAlign = 'MiddleCenter'
    $centralHint.SetBounds(30, 58, 685, 38)
    $centralForm.Controls.Add($centralHint)

    $urlLabel = New-Object System.Windows.Forms.Label
    $urlLabel.Text = 'عنوان خادم التراخيص HTTPS'
    $urlLabel.SetBounds(40, 105, 675, 22)
    $centralForm.Controls.Add($urlLabel)
    $centralUrl = New-Object System.Windows.Forms.TextBox
    $centralUrl.Font = New-Object System.Drawing.Font('Consolas', 10)
    $centralUrl.RightToLeft = [System.Windows.Forms.RightToLeft]::No
    $centralUrl.Text = [IO.File]::ReadAllText((Join-Path $PSScriptRoot '..\license-server.txt')).Trim()
    $centralUrl.SetBounds(40, 129, 675, 32)
    $centralForm.Controls.Add($centralUrl)

    $tokenLabel = New-Object System.Windows.Forms.Label
    $tokenLabel.Text = 'سر الإدارة (لا تضعه في حزمة العملاء)'
    $tokenLabel.SetBounds(40, 168, 675, 22)
    $centralForm.Controls.Add($tokenLabel)
    $centralToken = New-Object System.Windows.Forms.TextBox
    $centralToken.UseSystemPasswordChar = $true
    $centralToken.Font = New-Object System.Drawing.Font('Consolas', 10)
    $centralToken.RightToLeft = [System.Windows.Forms.RightToLeft]::No
    $centralToken.SetBounds(40, 192, 675, 32)
    $centralForm.Controls.Add($centralToken)

    $loadButton = New-Object System.Windows.Forms.Button
    $loadButton.Text = 'تحميل الفروع المسجلة'
    $loadButton.SetBounds(40, 234, 675, 34)
    $loadButton.BackColor = [System.Drawing.Color]::FromArgb(38, 62, 83)
    $loadButton.ForeColor = [System.Drawing.Color]::White
    $loadButton.FlatStyle = 'Flat'
    $centralForm.Controls.Add($loadButton)

    $branches = New-Object System.Windows.Forms.ComboBox
    $branches.DropDownStyle = 'DropDownList'
    $branches.SetBounds(40, 274, 675, 32)
    $centralForm.Controls.Add($branches)

    $deviceLabel = New-Object System.Windows.Forms.Label
    $deviceLabel.Text = 'معرّف الجهاز'
    $deviceLabel.SetBounds(40, 312, 675, 22)
    $centralForm.Controls.Add($deviceLabel)
    $centralMachine = New-Object System.Windows.Forms.TextBox
    $centralMachine.Font = New-Object System.Drawing.Font('Consolas', 10)
    $centralMachine.RightToLeft = [System.Windows.Forms.RightToLeft]::No
    $centralMachine.Text = $machineId.Text.Trim().ToUpperInvariant()
    $centralMachine.SetBounds(40, 336, 675, 32)
    $centralForm.Controls.Add($centralMachine)

    $branchLabel = New-Object System.Windows.Forms.Label
    $branchLabel.Text = 'كود المطعم'
    $branchLabel.SetBounds(40, 374, 675, 22)
    $centralForm.Controls.Add($branchLabel)
    $centralRestaurant = New-Object System.Windows.Forms.TextBox
    $centralRestaurant.RightToLeft = [System.Windows.Forms.RightToLeft]::No
    $centralRestaurant.Text = $restaurantCode.Text.Trim()
    $centralRestaurant.SetBounds(40, 398, 675, 32)
    $centralForm.Controls.Add($centralRestaurant)

    $expiryCheck = New-Object System.Windows.Forms.CheckBox
    $expiryCheck.Text = 'ترخيص مدى الحياة (بدون تاريخ انتهاء)'
    $expiryCheck.Checked = $duration.SelectedIndex -eq 9
    $expiryCheck.SetBounds(40, 437, 675, 25)
    $centralForm.Controls.Add($expiryCheck)

    $centralExpiry = New-Object System.Windows.Forms.DateTimePicker
    $centralExpiry.Format = [System.Windows.Forms.DateTimePickerFormat]::Custom
    $centralExpiry.CustomFormat = 'yyyy-MM-dd   HH:mm'
    $centralExpiry.ShowUpDown = $true
    $centralExpiry.Font = New-Object System.Drawing.Font('Segoe UI', 11)
    $centralExpiry.Value = $expiryPicker.Value
    $centralExpiry.Enabled = -not $expiryCheck.Checked
    $centralExpiry.SetBounds(40, 465, 675, 36)
    $centralForm.Controls.Add($centralExpiry)
    $expiryCheck.Add_CheckedChanged({
        $centralExpiry.Enabled = -not $expiryCheck.Checked
    }.GetNewClosure())

    $centralStatus = New-Object System.Windows.Forms.Label
    $centralStatus.Text = 'لازم تثبّت خادم التراخيص على عنوان HTTPS عام، ثم تكتب العنوان وسر الإدارة هنا.'
    $centralStatus.ForeColor = [System.Drawing.Color]::FromArgb(255, 194, 86)
    $centralStatus.TextAlign = 'MiddleCenter'
    $centralStatus.SetBounds(35, 505, 685, 36)
    $centralForm.Controls.Add($centralStatus)

    $saveCentralButton = New-Object System.Windows.Forms.Button
    $saveCentralButton.Text = 'تحديث الترخيص المركزي'
    $saveCentralButton.SetBounds(40, 545, 215, 40)
    $saveCentralButton.BackColor = [System.Drawing.Color]::FromArgb(83, 75, 230)
    $saveCentralButton.ForeColor = [System.Drawing.Color]::White
    $saveCentralButton.FlatStyle = 'Flat'
    $centralForm.Controls.Add($saveCentralButton)

    $saveClientUrlButton = New-Object System.Windows.Forms.Button
    $saveClientUrlButton.Text = 'حفظ العنوان لحزم العملاء'
    $saveClientUrlButton.SetBounds(270, 545, 215, 40)
    $saveClientUrlButton.BackColor = [System.Drawing.Color]::FromArgb(38, 105, 88)
    $saveClientUrlButton.ForeColor = [System.Drawing.Color]::White
    $saveClientUrlButton.FlatStyle = 'Flat'
    $centralForm.Controls.Add($saveClientUrlButton)

    $revokeCentralButton = New-Object System.Windows.Forms.Button
    $revokeCentralButton.Text = 'إيقاف الفرع فورًا'
    $revokeCentralButton.SetBounds(500, 545, 215, 40)
    $revokeCentralButton.BackColor = [System.Drawing.Color]::FromArgb(170, 53, 65)
    $revokeCentralButton.ForeColor = [System.Drawing.Color]::White
    $revokeCentralButton.FlatStyle = 'Flat'
    $centralForm.Controls.Add($revokeCentralButton)

    $validateCentralUrl = {
        $baseUrl = $centralUrl.Text.Trim().TrimEnd('/')
        if ($baseUrl -notmatch '^https://[^/]+$' -and
            $baseUrl -notmatch '^http://(localhost|127\.0\.0\.1)(:\d+)?$') {
            throw 'اكتب عنوان HTTPS للخدمة، مثل https://license.your-domain.com'
        }
        return $baseUrl
    }.GetNewClosure()

    $callCentralApi = {
        $baseUrl = & $validateCentralUrl
        if ([string]::IsNullOrWhiteSpace($centralToken.Text) -or $centralToken.Text.Length -lt 32) {
            throw 'أدخل سر الإدارة الصحيح (32 خانة على الأقل).'
        }
        [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
        $headers = @{ Authorization = 'Bearer ' + $centralToken.Text }
        return @{ BaseUrl = $baseUrl; Headers = $headers }
    }.GetNewClosure()

    $loadButton.Add_Click({
        try {
            $api = & $callCentralApi
            $response = Invoke-RestMethod -Uri ($api.BaseUrl + '/v1/admin/licenses') -Headers $api.Headers -TimeoutSec 10
            $branches.Items.Clear()
            foreach ($record in $response.licenses) {
                $expiryDisplay = if ($record.expiresAt) { $record.expiresAt } else { 'مدى الحياة' }
                $labelText = '{0} | {1} | {2}' -f $record.restaurant, $record.machineId, $expiryDisplay
                [void]$branches.Items.Add([pscustomobject]@{
                    Label = $labelText
                    MachineId = $record.machineId
                    Restaurant = $record.restaurant
                    ExpiresAt = $record.expiresAt
                })
            }
            $branches.DisplayMember = 'Label'
            $centralStatus.Text = "تم تحميل $($response.licenses.Count) ترخيص مركزي."
            $centralStatus.ForeColor = [System.Drawing.Color]::LightGreen
        } catch {
            $centralStatus.Text = $_.Exception.Message
            $centralStatus.ForeColor = [System.Drawing.Color]::Salmon
        }
    }.GetNewClosure())

    $branches.Add_SelectedIndexChanged({
        $selected = $branches.SelectedItem
        if ($selected) {
            $centralMachine.Text = $selected.MachineId
            $centralRestaurant.Text = $selected.Restaurant
            $expiryCheck.Checked = -not [bool]$selected.ExpiresAt
            if ($selected.ExpiresAt) {
                $centralExpiry.Value = [datetime]::Parse(
                    $selected.ExpiresAt,
                    [Globalization.CultureInfo]::InvariantCulture,
                    [Globalization.DateTimeStyles]::AdjustToLocal
                )
            }
        }
    }.GetNewClosure())

    $saveCentralButton.Add_Click({
        try {
            $api = & $callCentralApi
            $id = $centralMachine.Text.Trim().ToUpperInvariant()
            $restaurant = $centralRestaurant.Text.Trim()
            if ($id -notmatch '^[A-F0-9]{64}$') { throw 'أدخل معرّف الجهاز الصحيح المكوّن من 64 خانة.' }
            if ($restaurant -notmatch '^[A-Za-z0-9_-]{1,64}$') { throw 'كود المطعم يجب أن يكون أحرفًا إنجليزية أو أرقامًا أو شرطة.' }
            $expiresAt = $null
            if (-not $expiryCheck.Checked) {
                $selectedExpiry = $centralExpiry.Value
                $selectedExpiry = $selectedExpiry.AddSeconds(-$selectedExpiry.Second).AddMilliseconds(-$selectedExpiry.Millisecond)
                $localExpiry = [datetime]::SpecifyKind($selectedExpiry, [DateTimeKind]::Local)
                if ($localExpiry -le [datetime]::Now) { throw 'اختر موعد انتهاء في المستقبل.' }
                $expiresAt = $localExpiry.ToUniversalTime().ToString("yyyy-MM-dd'T'HH:mm:ss'Z'", [Globalization.CultureInfo]::InvariantCulture)
            }
            $body = @{
                machineId = $id
                restaurant = $restaurant
                enabled = $true
                expiresAt = $expiresAt
            } | ConvertTo-Json -Compress
            $result = Invoke-RestMethod -Uri ($api.BaseUrl + '/v1/admin/licenses') -Method Post `
                -Headers $api.Headers -ContentType 'application/json' -Body $body -TimeoutSec 10
            $expiryText = if ($result.expiresAt) { $result.expiresAt } else { 'مدى الحياة' }
            $centralStatus.Text = "تم تحديث الترخيص المركزي. الانتهاء: $expiryText. سيطبق الجهاز التغيير خلال ثوانٍ."
            $centralStatus.ForeColor = [System.Drawing.Color]::LightGreen
        } catch {
            $centralStatus.Text = $_.Exception.Message
            $centralStatus.ForeColor = [System.Drawing.Color]::Salmon
        }
    }.GetNewClosure())

    $saveClientUrlButton.Add_Click({
        try {
            $baseUrl = & $validateCentralUrl
            $clientConfigPath = Join-Path $PSScriptRoot '..\license-server.txt'
            [IO.File]::WriteAllText($clientConfigPath, $baseUrl, (New-Object System.Text.UTF8Encoding($false)))
            $centralStatus.Text = 'تم حفظ العنوان. أعد بناء حزمة العميل وثبّتها كي تتصل بالخدمة المركزية.'
            $centralStatus.ForeColor = [System.Drawing.Color]::LightGreen
        } catch {
            $centralStatus.Text = $_.Exception.Message
            $centralStatus.ForeColor = [System.Drawing.Color]::Salmon
        }
    }.GetNewClosure())

    $revokeCentralButton.Add_Click({
        try {
            $api = & $callCentralApi
            $id = $centralMachine.Text.Trim().ToUpperInvariant()
            $restaurant = $centralRestaurant.Text.Trim()
            if ($id -notmatch '^[A-F0-9]{64}$') { throw 'أدخل معرّف الجهاز الصحيح المكوّن من 64 خانة.' }
            if ($restaurant -notmatch '^[A-Za-z0-9_-]{1,64}$') { throw 'كود المطعم يجب أن يكون أحرفًا إنجليزية أو أرقامًا أو شرطة.' }
            $body = @{
                machineId = $id
                restaurant = $restaurant
                enabled = $false
                expiresAt = $null
            } | ConvertTo-Json -Compress
            Invoke-RestMethod -Uri ($api.BaseUrl + '/v1/admin/licenses') -Method Post `
                -Headers $api.Headers -ContentType 'application/json' -Body $body -TimeoutSec 10 | Out-Null
            $centralStatus.Text = 'تم إيقاف الترخيص؛ سيُمنع الجهاز من العمل خلال ثوانٍ.'
            $centralStatus.ForeColor = [System.Drawing.Color]::LightGreen
        } catch {
            $centralStatus.Text = $_.Exception.Message
            $centralStatus.ForeColor = [System.Drawing.Color]::Salmon
        }
    }.GetNewClosure())

    [void]$centralForm.ShowDialog($form)
}

$centralButton.Add_Click({ Show-CentralLicenseManager })

$duration.Add_SelectedIndexChanged({
    switch ($duration.SelectedIndex) {
        0 { $expiryPicker.Value = [datetime]::Now.AddMinutes(1); $expiryPicker.Enabled = $false }
        1 { $expiryPicker.Value = [datetime]::Now.AddDays(1); $expiryPicker.Enabled = $false }
        2 { $expiryPicker.Value = [datetime]::Now.AddDays(2); $expiryPicker.Enabled = $false }
        3 { $expiryPicker.Value = [datetime]::Now.AddDays(7); $expiryPicker.Enabled = $false }
        4 { $expiryPicker.Value = [datetime]::Now.AddMonths(1); $expiryPicker.Enabled = $false }
        5 { $expiryPicker.Value = [datetime]::Now.AddMonths(2); $expiryPicker.Enabled = $false }
        6 { $expiryPicker.Value = [datetime]::Now.AddYears(1); $expiryPicker.Enabled = $false }
        7 { $expiryPicker.Value = [datetime]::Now.AddYears(2); $expiryPicker.Enabled = $false }
        8 { $expiryPicker.Enabled = $true }
        9 { $expiryPicker.Enabled = $false }
    }
})

$issueButton.Add_Click({
    try {
        $id = $machineId.Text.Trim().ToUpperInvariant()
        $restaurant = $restaurantCode.Text.Trim()
        if ($id -notmatch '^[A-F0-9]{64}$') {
            throw 'أدخل معرّف الجهاز الصحيح المكوّن من 64 خانة.'
        }
        if ($restaurant -notmatch '^[A-Za-z0-9_-]{1,64}$') {
            throw 'استخدم في كود المطعم أحرفًا إنجليزية أو أرقامًا أو شرطة فقط.'
        }
        if (-not (Test-Path -LiteralPath $keyPath -PathType Leaf)) {
            throw "ملف مفتاح التوقيع غير موجود:`r`n$keyPath"
        }

        $isLifetime = $duration.SelectedIndex -eq 9
        $expiresUtc = ''
        if (-not $isLifetime) {
            if ($duration.SelectedIndex -ne 8) {
                switch ($duration.SelectedIndex) {
                    0 { $expiryPicker.Value = [datetime]::Now.AddMinutes(1) }
                    1 { $expiryPicker.Value = [datetime]::Now.AddDays(1) }
                    2 { $expiryPicker.Value = [datetime]::Now.AddDays(2) }
                    3 { $expiryPicker.Value = [datetime]::Now.AddDays(7) }
                    4 { $expiryPicker.Value = [datetime]::Now.AddMonths(1) }
                    5 { $expiryPicker.Value = [datetime]::Now.AddMonths(2) }
                    6 { $expiryPicker.Value = [datetime]::Now.AddYears(1) }
                    7 { $expiryPicker.Value = [datetime]::Now.AddYears(2) }
                }
            }
            $selectedExpiry = $expiryPicker.Value
            if ($duration.SelectedIndex -eq 8) {
                $selectedExpiry = $selectedExpiry.AddSeconds(-$selectedExpiry.Second).AddMilliseconds(-$selectedExpiry.Millisecond)
            }
            $localExpiry = [datetime]::SpecifyKind($selectedExpiry, [DateTimeKind]::Local)
            if ($localExpiry -le [datetime]::Now) {
                throw 'اختر تاريخًا ووقتًا في المستقبل.'
            }
            $expiresUtc = $localExpiry.ToUniversalTime().ToString(
                "yyyy-MM-dd'T'HH:mm:ss'Z'",
                [Globalization.CultureInfo]::InvariantCulture
            )
        }

        $payloadObject = [ordered]@{
            version    = '2'
            mid        = $id
            restaurant = $restaurant
            lifetime   = $isLifetime
            expires    = $expiresUtc
        }
        $payload = $payloadObject | ConvertTo-Json -Compress
        $utf8 = New-Object System.Text.UTF8Encoding($false)
        $payloadBytes = $utf8.GetBytes($payload)
        $rsa = New-Object System.Security.Cryptography.RSACryptoServiceProvider
        try {
            $rsa.PersistKeyInCsp = $false
            $rsa.FromXmlString([IO.File]::ReadAllText($keyPath))
            $signature = $rsa.SignData($payloadBytes, 'SHA256')
        } finally {
            $rsa.Dispose()
        }

        $toBase64Url = {
            param([byte[]]$Bytes)
            [Convert]::ToBase64String($Bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_')
        }
        $licenseBox.Text = (& $toBase64Url $payloadBytes) + '.' + (& $toBase64Url $signature)
        $copyButton.Enabled = $true
        $expiryDescription = if ($isLifetime) { 'مدى الحياة' } else { $expiresUtc }
        [System.Windows.Forms.MessageBox]::Show(
            "تم إصدار كود التفعيل بنجاح.`r`nالانتهاء: $expiryDescription",
            'تم إصدار الترخيص',
            [System.Windows.Forms.MessageBoxButtons]::OK,
            [System.Windows.Forms.MessageBoxIcon]::Information
        ) | Out-Null
    } catch {
        [System.Windows.Forms.MessageBox]::Show(
            $_.Exception.Message,
            'تعذر إصدار الترخيص',
            [System.Windows.Forms.MessageBoxButtons]::OK,
            [System.Windows.Forms.MessageBoxIcon]::Error
        ) | Out-Null
    }
})

$copyButton.Add_Click({
    if (-not [string]::IsNullOrWhiteSpace($licenseBox.Text)) {
        [System.Windows.Forms.Clipboard]::SetText($licenseBox.Text)
        [System.Windows.Forms.MessageBox]::Show(
            'تم نسخ كود التفعيل. أرسله لصاحب الجهاز والصقه في شاشة التفعيل.',
            'تم النسخ',
            [System.Windows.Forms.MessageBoxButtons]::OK,
            [System.Windows.Forms.MessageBoxIcon]::Information
        ) | Out-Null
    }
})

[void]$form.ShowDialog()
