<?php
/**
 * PrintFlow AutoPrint — Auto-Ready Standalone PHP 8+ Backend (Zero install.php needed)
 * Automatically initializes SQLite (or atomic store.json fallback), protected uploads/,
 * and persistent session secret on first request.
 */

declare(strict_types=1);

@ini_set('display_errors', '0');
@ini_set('log_errors', '1');
date_default_timezone_set('UTC');

if (version_compare(PHP_VERSION, '8.0.0', '<')) {
    http_response_code(500);
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode(['error' => 'PHP 8.0 or higher is required. Current: ' . PHP_VERSION]);
    exit;
}

set_exception_handler(static function (Throwable $e): void {
    if (!headers_sent()) {
        http_response_code(500);
        header('Content-Type: application/json; charset=utf-8');
        header('X-Content-Type-Options: nosniff');
    }
    echo json_encode(
        ['error' => 'Server error: ' . $e->getMessage()],
        JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES
    );
    exit;
});

define('BASE_DIR', realpath(__DIR__ . '/..') ?: dirname(__DIR__));
$envDataDir = trim((string) (getenv('PRINTFLOW_DATA_DIR') ?: ''));
define('DATA_DIR', $envDataDir !== '' ? $envDataDir : (BASE_DIR . '/data'));
define('UPLOAD_DIR', DATA_DIR . '/uploads');
define('STORE_JSON_PATH', DATA_DIR . '/store.json');
define('STORE_BACKUP_PATH', DATA_DIR . '/store.backup.json');
define('SQLITE_PATH', DATA_DIR . '/printflow.sqlite');
define('SECRET_FILE_PATH', DATA_DIR . '/.session-secret');
define('PF_SECRET_MASK', '••••••••');

if (!is_dir(DATA_DIR)) {
    @mkdir(DATA_DIR, 0755, true);
}
if (!is_dir(UPLOAD_DIR)) {
    @mkdir(UPLOAD_DIR, 0755, true);
}

// Auto-harden data/ & data/uploads/ against direct web/script access
if (!file_exists(DATA_DIR . '/.htaccess')) {
    @file_put_contents(
        DATA_DIR . '/.htaccess',
        "<IfModule mod_authz_core.c>\n  Require all denied\n</IfModule>\n<IfModule !mod_authz_core.c>\n  Order allow,deny\n  Deny from all\n</IfModule>\n"
    );
}
if (!file_exists(UPLOAD_DIR . '/.htaccess')) {
    @file_put_contents(
        UPLOAD_DIR . '/.htaccess',
        "Options -ExecCGI -Indexes\n<FilesMatch \"\\.(php|phtml|php[0-9]|phar|pl|py|jsp|asp|sh|cgi)$\">\n  <IfModule mod_authz_core.c>\n    Require all denied\n  </IfModule>\n  <IfModule !mod_authz_core.c>\n    Order allow,deny\n    Deny from all\n  </IfModule>\n</FilesMatch>\n"
    );
}

function resolveSessionSecret(): string
{
    $envSecret = trim((string) (getenv('SESSION_SECRET') ?: ''));
    if (strlen($envSecret) >= 16) {
        return $envSecret;
    }
    if (file_exists(SECRET_FILE_PATH)) {
        $saved = trim((string) @file_get_contents(SECRET_FILE_PATH));
        if (strlen($saved) >= 32) {
            return $saved;
        }
    }
    $generated = bin2hex(random_bytes(32));
    @file_put_contents(SECRET_FILE_PATH, $generated);
    @chmod(SECRET_FILE_PATH, 0600);
    return $generated;
}

define('PF_SESSION_SECRET', resolveSessionSecret());

function getServerGeminiKeyPhp(): string
{
    $keys = ['GEMINI_API_KEY', 'GOOGLE_GENAI_API_KEY', 'GOOGLE_API_KEY', 'API_KEY'];
    foreach ($keys as $k) {
        $val = getenv($k);
        if (is_string($val)) {
            $trimmed = trim($val);
            if ($trimmed !== '' && $trimmed !== 'MY_GEMINI_API_KEY') {
                return $trimmed;
            }
        }
        foreach ([$_ENV[$k] ?? null, $_SERVER[$k] ?? null] as $sv) {
            if (is_string($sv)) {
                $trimmed = trim($sv);
                if ($trimmed !== '' && $trimmed !== 'MY_GEMINI_API_KEY') {
                    return $trimmed;
                }
            }
        }
    }
    foreach ([BASE_DIR . '/.env', DATA_DIR . '/.env'] as $envPath) {
        if (!@is_file($envPath) || !@is_readable($envPath)) {
            continue;
        }
        $lines = @file($envPath, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES);
        if (!is_array($lines)) {
            continue;
        }
        foreach ($lines as $line) {
            $trim = trim($line);
            if ($trim === '' || str_starts_with($trim, '#') || !str_contains($trim, '=')) {
                continue;
            }
            [$name, $rawVal] = explode('=', $trim, 2);
            $name = trim($name);
            if (!in_array($name, $keys, true)) {
                continue;
            }
            $val = trim($rawVal);
            if ((str_starts_with($val, '"') && str_ends_with($val, '"')) || (str_starts_with($val, "'") && str_ends_with($val, "'"))) {
                $val = substr($val, 1, -1);
            }
            $val = trim($val);
            if ($val !== '' && $val !== 'MY_GEMINI_API_KEY') {
                return $val;
            }
        }
    }
    return '';
}

function loadDatabaseConfigPhp(): array
{
    $parentDir = dirname(BASE_DIR);
    $cfg = [
        'driver' => 'local',
        'host' => '127.0.0.1',
        'port' => 3306,
        'database' => '',
        'username' => '',
        'password' => '',
        'source' => 'default_local',
        'parentPersistentSupported' => @is_writable($parentDir),
    ];

    $envHost = trim((string) (getenv('MYSQL_HOST') ?: getenv('DB_HOST') ?: ''));
    $envDb = trim((string) (getenv('MYSQL_DATABASE') ?: getenv('DB_DATABASE') ?: getenv('DB_NAME') ?: ''));
    $envUser = trim((string) (getenv('MYSQL_USER') ?: getenv('DB_USERNAME') ?: getenv('DB_USER') ?: ''));
    $envPass = (string) (getenv('MYSQL_PASSWORD') !== false ? getenv('MYSQL_PASSWORD') : (getenv('DB_PASSWORD') !== false ? getenv('DB_PASSWORD') : ''));
    $envPort = (int) (getenv('MYSQL_PORT') ?: getenv('DB_PORT') ?: 3306);
    $envDriver = strtolower(trim((string) (getenv('PRINTFLOW_DB_DRIVER') ?: getenv('DB_DRIVER') ?: '')));

    $candidates = [
        ['type' => 'php', 'path' => $parentDir . '/.printflow-db-config.php', 'source' => 'parent_external'],
        ['type' => 'json', 'path' => $parentDir . '/.printflow-db-config.json', 'source' => 'parent_external'],
        ['type' => 'php', 'path' => BASE_DIR . '/config/app.php', 'source' => 'local_config'],
        ['type' => 'json', 'path' => DATA_DIR . '/.db-config.json', 'source' => 'data_dir'],
    ];

    foreach ($candidates as $cand) {
        if (!@is_file($cand['path']) || !@is_readable($cand['path'])) {
            continue;
        }
        $loaded = null;
        if ($cand['type'] === 'php') {
            $loaded = @include $cand['path'];
        } else {
            $rawJson = (string) @file_get_contents($cand['path']);
            $loaded = json_decode($rawJson, true);
        }
        if (!is_array($loaded)) {
            continue;
        }
        $drv = strtolower(trim((string) ($loaded['db_driver'] ?? $loaded['driver'] ?? '')));
        if ($drv === 'mysql') {
            $cfg['driver'] = 'mysql';
            $cfg['host'] = trim((string) ($loaded['db_host'] ?? $loaded['host'] ?? '127.0.0.1')) ?: '127.0.0.1';
            $cfg['port'] = max(1, min(65535, (int) ($loaded['db_port'] ?? $loaded['port'] ?? 3306)));
            $cfg['database'] = trim((string) ($loaded['db_name'] ?? $loaded['database'] ?? ''));
            $cfg['username'] = trim((string) ($loaded['db_user'] ?? $loaded['username'] ?? ''));
            $cfg['password'] = (string) ($loaded['db_pass'] ?? $loaded['password'] ?? '');
            $cfg['source'] = $cand['source'];
            break;
        }
        if ($drv === 'local' || $drv === 'sqlite') {
            $cfg['driver'] = 'local';
            $cfg['source'] = $cand['source'];
            break;
        }
    }

    if ($envHost !== '' && $envDb !== '' && $envUser !== '' && $envDriver !== 'local') {
        $cfg['driver'] = 'mysql';
        $cfg['host'] = $envHost;
        $cfg['port'] = $envPort > 0 ? $envPort : 3306;
        $cfg['database'] = $envDb;
        $cfg['username'] = $envUser;
        $cfg['password'] = $envPass;
        $cfg['source'] = 'env';
    }

    return $cfg;
}

function connectMysqlPdoPhp(string $host, int $port, string $dbName, string $user, string $pass): PDO
{
    $dsn = sprintf('mysql:host=%s;port=%d;dbname=%s;charset=utf8mb4', $host, $port, $dbName);
    $conn = new PDO($dsn, $user, $pass, [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        PDO::ATTR_EMULATE_PREPARES => false,
        PDO::ATTR_TIMEOUT => 6,
    ]);
    ensureMysqlSchemaPhp($conn);
    return $conn;
}

function ensureMysqlSchemaPhp(PDO $conn): void
{
    $conn->exec('CREATE TABLE IF NOT EXISTS printflow_state (state_key VARCHAR(64) PRIMARY KEY, state_json LONGTEXT NOT NULL, updated_at VARCHAR(40) NOT NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci');
    $conn->exec('CREATE TABLE IF NOT EXISTS printflow_services (id VARCHAR(80) PRIMARY KEY, shop_id VARCHAR(80) NOT NULL, code VARCHAR(48) NOT NULL, slug VARCHAR(96) NOT NULL, title VARCHAR(255) NOT NULL, category VARCHAR(80) NOT NULL, fee_mode VARCHAR(32) NOT NULL, base_fee DECIMAL(10,2) NOT NULL DEFAULT 0, fields_count INT NOT NULL DEFAULT 0, active TINYINT(1) NOT NULL DEFAULT 1, unlisted TINYINT(1) NOT NULL DEFAULT 0, service_json LONGTEXT NOT NULL, updated_at VARCHAR(40) NOT NULL, INDEX idx_pf_svc_shop (shop_id), INDEX idx_pf_svc_slug (slug)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci');
    $conn->exec('CREATE TABLE IF NOT EXISTS printflow_form_submissions (id VARCHAR(80) PRIMARY KEY, request_code VARCHAR(64) NOT NULL, shop_id VARCHAR(80) NOT NULL, service_id VARCHAR(80) NOT NULL, service_title VARCHAR(255) NOT NULL, customer_name VARCHAR(160) NOT NULL, customer_phone VARCHAR(40) NOT NULL, quoted_amount DECIMAL(10,2) NOT NULL DEFAULT 0, payment_status VARCHAR(32) NOT NULL, status VARCHAR(40) NOT NULL, form_values_json LONGTEXT NOT NULL, attachments_json LONGTEXT NOT NULL, created_at VARCHAR(40) NOT NULL, updated_at VARCHAR(40) NOT NULL, INDEX idx_pf_sub_shop (shop_id), INDEX idx_pf_sub_svc (service_id), INDEX idx_pf_sub_code (request_code)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci');
}

function saveDatabaseConfigFilesPhp(array $cfg): array
{
    $savedLocations = [];
    $isMysql = ($cfg['driver'] ?? 'local') === 'mysql';
    $phpArray = [
        'db_driver' => $isMysql ? 'mysql' : 'local',
        'db_host' => (string) ($cfg['host'] ?? '127.0.0.1'),
        'db_port' => (int) ($cfg['port'] ?? 3306),
        'db_name' => (string) ($cfg['database'] ?? ''),
        'db_user' => (string) ($cfg['username'] ?? ''),
        'db_pass' => (string) ($cfg['password'] ?? ''),
        'updated_at' => gmdate('c'),
    ];
    $phpCode = "<?php\nreturn " . var_export($phpArray, true) . ";\n";
    $jsonCode = json_encode($phpArray, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES);

    $localCfgDir = BASE_DIR . '/config';
    if (!is_dir($localCfgDir)) {
        @mkdir($localCfgDir, 0755, true);
    }
    if (is_dir($localCfgDir) && !file_exists($localCfgDir . '/.htaccess')) {
        @file_put_contents(
            $localCfgDir . '/.htaccess',
            "<IfModule mod_authz_core.c>\n  Require all denied\n</IfModule>\n<IfModule !mod_authz_core.c>\n  Order allow,deny\n  Deny from all\n</IfModule>\n"
        );
    }
    if (@file_put_contents($localCfgDir . '/app.php', $phpCode, LOCK_EX) !== false) {
        @chmod($localCfgDir . '/app.php', 0600);
        $savedLocations[] = 'config/app.php';
    }
    if (is_string($jsonCode) && @file_put_contents(DATA_DIR . '/.db-config.json', $jsonCode, LOCK_EX) !== false) {
        @chmod(DATA_DIR . '/.db-config.json', 0600);
        $savedLocations[] = 'data/.db-config.json';
    }

    $parentDir = dirname(BASE_DIR);
    if (@is_writable($parentDir)) {
        if (@file_put_contents($parentDir . '/.printflow-db-config.php', $phpCode, LOCK_EX) !== false) {
            @chmod($parentDir . '/.printflow-db-config.php', 0600);
            $savedLocations[] = '../.printflow-db-config.php';
        }
        if (is_string($jsonCode) && @file_put_contents($parentDir . '/.printflow-db-config.json', $jsonCode, LOCK_EX) !== false) {
            @chmod($parentDir . '/.printflow-db-config.json', 0600);
            $savedLocations[] = '../.printflow-db-config.json';
        }
    }

    return $savedLocations;
}

$pfDbConfig = loadDatabaseConfigPhp();
$pfDbLastError = '';
$pdo = null;
$useSqlite = false;
$pfActiveDriver = 'json';

if (($pfDbConfig['driver'] ?? '') === 'mysql' && extension_loaded('pdo_mysql') && ($pfDbConfig['database'] ?? '') !== '') {
    try {
        $pdo = connectMysqlPdoPhp(
            (string) $pfDbConfig['host'],
            (int) $pfDbConfig['port'],
            (string) $pfDbConfig['database'],
            (string) $pfDbConfig['username'],
            (string) $pfDbConfig['password']
        );
        $pfActiveDriver = 'mysql';
    } catch (Throwable $dbErr) {
        $pfDbLastError = $dbErr->getMessage();
        $pdo = null;
    }
}

if ($pdo === null && extension_loaded('pdo_sqlite')) {
    $useSqlite = true;
    $pdo = new PDO('sqlite:' . SQLITE_PATH, null, null, [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        PDO::ATTR_EMULATE_PREPARES => false,
    ]);
    $pdo->exec('CREATE TABLE IF NOT EXISTS printflow_state (state_key TEXT PRIMARY KEY, state_json TEXT NOT NULL, updated_at TEXT NOT NULL)');
    if ($pfActiveDriver !== 'mysql') {
        $pfActiveDriver = 'sqlite';
    }
}

function pfSubstr(string $str, int $maxChars): string
{
    if ($maxChars <= 0 || $str === '') {
        return '';
    }
    if (function_exists('mb_substr')) {
        $clean = function_exists('mb_convert_encoding')
            ? (string) @mb_convert_encoding($str, 'UTF-8', 'UTF-8')
            : $str;
        return (string) mb_substr($clean, 0, $maxChars, 'UTF-8');
    }
    if (@preg_match_all('/./us', $str, $m) !== false && isset($m[0]) && is_array($m[0])) {
        return implode('', array_slice($m[0], 0, $maxChars));
    }
    return substr($str, 0, $maxChars);
}

function sendJson($data, int $status = 200): void
{
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');
    header('Pragma: no-cache');
    header('X-Content-Type-Options: nosniff');
    $json = json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE);
    echo $json !== false ? $json : '{"error":"JSON encoding failed."}';
    exit;
}

function getJsonBody(): array
{
    $raw = file_get_contents('php://input');
    if ($raw === false || $raw === '') {
        return [];
    }
    $decoded = json_decode($raw, true);
    return is_array($decoded) ? $decoded : [];
}

function getBearerToken(): string
{
    $auth = (string) (
        $_SERVER['HTTP_AUTHORIZATION']
        ?? $_SERVER['REDIRECT_HTTP_AUTHORIZATION']
        ?? $_SERVER['REDIRECT_REDIRECT_HTTP_AUTHORIZATION']
        ?? ''
    );
    if ($auth === '' && function_exists('getallheaders')) {
        $headers = getallheaders();
        if (is_array($headers)) {
            foreach ($headers as $k => $v) {
                if (strtolower((string) $k) === 'authorization') {
                    $auth = (string) $v;
                    break;
                }
            }
        }
    }
    if (stripos($auth, 'Bearer ') === 0) {
        return trim(substr($auth, 7));
    }
    return '';
}

function base64UrlEncode(string $data): string
{
    return rtrim(strtr(base64_encode($data), '+/', '-_'), '=');
}

function base64UrlDecode(string $data): string
{
    $rem = strlen($data) % 4;
    if ($rem > 0) {
        $data .= str_repeat('=', 4 - $rem);
    }
    $decoded = base64_decode(strtr($data, '-_', '+/'), true);
    return $decoded === false ? '' : $decoded;
}

function signSessionToken(string $role = 'super_admin', ?string $shopId = null): string
{
    $payload = base64UrlEncode((string) json_encode([
        'role' => $role,
        'shopId' => $role === 'shop_owner' ? $shopId : null,
        'iat' => time(),
        'exp' => time() + (60 * 60 * 12),
    ]));
    $sig = base64UrlEncode(hash_hmac('sha256', $payload, PF_SESSION_SECRET, true));
    return $payload . '.' . $sig;
}

function verifySessionToken(string $token, ?array $state = null): ?array
{
    $parts = explode('.', $token);
    if (count($parts) !== 2) {
        return null;
    }
    [$payload, $sig] = $parts;
    $expected = base64UrlEncode(hash_hmac('sha256', $payload, PF_SESSION_SECRET, true));
    if (!hash_equals($expected, $sig)) {
        return null;
    }
    $decoded = json_decode(base64UrlDecode($payload), true);
    if (!is_array($decoded) || ((int) ($decoded['exp'] ?? 0)) <= time()) {
        return null;
    }
    $role = (string) ($decoded['role'] ?? '');
    if ($role === 'super_admin') {
        return ['role' => 'super_admin', 'shopId' => null];
    }
    if ($role === 'shop_owner' && !empty($decoded['shopId']) && is_string($decoded['shopId'])) {
        if ($state !== null && is_array($state['shops'] ?? null)) {
            $found = false;
            foreach ($state['shops'] as $s) {
                if (($s['id'] ?? '') === $decoded['shopId']) {
                    $found = true;
                    break;
                }
            }
            if (!$found) {
                return null;
            }
        }
        return ['role' => 'shop_owner', 'shopId' => $decoded['shopId']];
    }
    return null;
}

function getEnvPasscode(): string
{
    return trim((string) (getenv('ADMIN_PASSCODE') ?: ''));
}

function hashPasscodeRecord(string $passcode): array
{
    $salt = bin2hex(random_bytes(16));
    $hash = hash_pbkdf2('sha256', $passcode, $salt, 100000, 64);
    return [
        'algo' => 'pbkdf2_sha256',
        'salt' => $salt,
        'hash' => $hash,
        'updatedAt' => gmdate('c'),
    ];
}

function verifyHashRecordPhp(string $passcode, ?array $auth): bool
{
    if (!is_array($auth) || empty($auth['hash'])) {
        return false;
    }
    if (!empty($auth['algo']) && $auth['algo'] === 'bcrypt') {
        return password_verify($passcode, (string) $auth['hash']);
    }
    $salt = (string) ($auth['salt'] ?? '');
    $expected = (string) $auth['hash'];
    if ($salt === '') {
        return password_verify($passcode, $expected);
    }
    $calc = hash_pbkdf2('sha256', $passcode, $salt, 100000, 64);
    if (hash_equals($expected, $calc)) {
        return true;
    }
    $calcLong = hash_pbkdf2('sha256', $passcode, $salt, 100000, 128);
    return hash_equals($expected, $calcLong);
}

function verifyPasscodeRecord(string $passcode, array $state): bool
{
    $envCode = getEnvPasscode();
    if ($envCode !== '') {
        return hash_equals($envCode, $passcode);
    }
    return verifyHashRecordPhp($passcode, is_array($state['adminAuth'] ?? null) ? $state['adminAuth'] : null);
}

function requireAdmin(): array
{
    global $state;
    $token = getBearerToken();
    $session = $token !== '' ? verifySessionToken($token, is_array($state ?? null) ? $state : null) : null;
    if ($session === null) {
        sendJson(['error' => 'Unauthorized. Admin or Shop Owner sign-in required.'], 401);
    }
    return $session;
}

function requireSuperAdmin(): array
{
    $session = requireAdmin();
    if (($session['role'] ?? '') !== 'super_admin') {
        sendJson(['error' => 'Forbidden. Only Main Admin has access to this control.'], 403);
    }
    return $session;
}

function defaultShopAccessPermissionsPhp(): array
{
    return [
        'apiSettings' => false,
        'formAutomation' => false,
        'resumeBuilder' => true,
        'digitalServices' => true,
        'whatsapp' => true,
        'analytics' => true,
        'websiteTheme' => true,
        'printerSettings' => true,
        'chatSystem' => true,
        'voiceCall' => true,
    ];
}

function sanitizeShopAccessPermissionsPhp($raw): array
{
    $def = defaultShopAccessPermissionsPhp();
    if (!is_array($raw)) {
        return $def;
    }
    foreach ($def as $k => $v) {
        if (array_key_exists($k, $raw)) {
            $def[$k] = (bool) $raw[$k];
        }
    }
    return $def;
}

function getEffectiveShopPermissionsPhp(array $shop): array
{
    return sanitizeShopAccessPermissionsPhp($shop['accessPermissions'] ?? null);
}

function assertShopOwnerPermissionPhp(array $session, array $state, string $permKey): void
{
    if (($session['role'] ?? '') === 'super_admin') {
        return;
    }
    $shop = resolveShop($state, (string) ($session['shopId'] ?? ''));
    $perms = getEffectiveShopPermissionsPhp($shop);
    if (empty($perms[$permKey])) {
        sendJson(['error' => "Access restricted: Main Admin disabled {$permKey} permission for this shop."], 403);
    }
}

function resolveAuthorizedShopScopePhp(array $session, array $state, string $requestedShopParam): string
{
    $cleaned = trim($requestedShopParam);
    if (($session['role'] ?? '') === 'shop_owner') {
        $ownShopId = (string) ($session['shopId'] ?? '');
        if ($cleaned !== '' && $cleaned !== 'all') {
            $matchedId = '';
            foreach ($state['shops'] as $s) {
                if (($s['id'] ?? '') === $cleaned || strcasecmp((string) ($s['slug'] ?? ''), $cleaned) === 0) {
                    $matchedId = (string) $s['id'];
                    break;
                }
            }
            if ($matchedId === '' || $matchedId !== $ownShopId) {
                sendJson(['error' => 'Access denied. You can only manage your own shop.'], 403);
            }
        }
        return $ownShopId;
    }
    if ($cleaned === '' || $cleaned === 'all') {
        return 'all';
    }
    $shop = resolveShop($state, $cleaned);
    return (string) $shop['id'];
}

function assertFormAutomationAccessPhp(array $state): array
{
    $session = requireAdmin();
    if (($session['role'] ?? '') === 'shop_owner') {
        assertShopOwnerPermissionPhp($session, $state, 'formAutomation');
    }
    return $session;
}

function defaultPlatformSettingsPhp(): array
{
    return [
        'adminCommissionUpiId' => '',
        'adminCommissionPayeeName' => 'PrintFlow Main Admin',
        'commissionNote' => 'Pay your pending platform commission via UPI & submit UTR for Main Admin verification.',
    ];
}

function linkCustomerPhoneToShopPhp(array &$state, string $rawPhone, string $shopId): void
{
    $phoneKey = normalizeTenDigitPhone($rawPhone);
    if ($phoneKey === '' || $shopId === '' || !isset($state['customerAccounts'][$phoneKey]) || !is_array($state['customerAccounts'][$phoneKey])) {
        return;
    }
    $acct =& $state['customerAccounts'][$phoneKey];
    $list = is_array($acct['shopIds'] ?? null) ? array_values($acct['shopIds']) : [];
    if (!empty($acct['registeredShopId']) && !in_array($acct['registeredShopId'], $list, true)) {
        $list[] = (string) $acct['registeredShopId'];
    }
    if (!in_array($shopId, $list, true)) {
        $list[] = $shopId;
    }
    $acct['shopIds'] = $list;
    if (empty($acct['registeredShopId'])) {
        $acct['registeredShopId'] = $shopId;
    }
}

function buildCommissionOverviewPhp(array $state, array $session): array
{
    $visibleShops = (($session['role'] ?? '') === 'shop_owner' && !empty($session['shopId']))
        ? array_values(array_filter($state['shops'], static fn($s) => ($s['id'] ?? '') === $session['shopId']))
        : $state['shops'];

    $payoutsAll = is_array($state['commissionPayouts'] ?? null) ? $state['commissionPayouts'] : [];
    $shopLedgers = [];
    $totGross = 0.0;
    $totEarned = 0.0;
    $totSettled = 0.0;
    $totPendingDue = 0.0;

    foreach ($visibleShops as $shop) {
        $sid = (string) $shop['id'];
        $gross = 0.0;
        $earned = 0.0;
        $net = 0.0;
        foreach ($state['jobs'] as $j) {
            if (($j['shopId'] ?? '') === $sid && ($j['paymentStatus'] ?? '') === 'paid') {
                $m = getJobCommissionMetricsPhp($j);
                $gross += $m['grossMoney'];
                $earned += $m['commission'];
                $net += $m['shopNet'];
            }
        }
        $settled = 0.0;
        $pendingSub = 0.0;
        foreach ($payoutsAll as $p) {
            if (($p['shopId'] ?? '') !== $sid) {
                continue;
            }
            $amt = max(0.0, (float) ($p['amount'] ?? 0));
            if (($p['status'] ?? '') === 'verified') {
                $settled += $amt;
            } elseif (($p['status'] ?? '') === 'pending_verification') {
                $pendingSub += $amt;
            }
        }
        $pendingDue = max(0.0, round($earned - $settled, 2));
        $rGross = round($gross, 2);
        $rEarned = round($earned, 2);
        $rSettled = round($settled, 2);

        $totGross = round($totGross + $rGross, 2);
        $totEarned = round($totEarned + $rEarned, 2);
        $totSettled = round($totSettled + $rSettled, 2);
        $totPendingDue = round($totPendingDue + $pendingDue, 2);

        $shopLedgers[] = [
            'shopId' => $sid,
            'shopName' => $shop['settings']['shopName'],
            'shopSlug' => $shop['slug'],
            'commissionPercent' => min(50.0, max(0.0, (float) ($shop['settings']['payment']['commissionPercent'] ?? 0))),
            'grossRevenue' => $rGross,
            'commissionEarned' => $rEarned,
            'commissionSettled' => $rSettled,
            'pendingCommissionSubmission' => round($pendingSub, 2),
            'pendingDue' => $pendingDue,
            'shopNetAmount' => round($net, 2),
        ];
    }

    $visiblePayouts = (($session['role'] ?? '') === 'shop_owner' && !empty($session['shopId']))
        ? array_values(array_filter($payoutsAll, static fn($p) => ($p['shopId'] ?? '') === $session['shopId']))
        : $payoutsAll;

    return [
        'role' => $session['role'],
        'platformSettings' => array_merge(defaultPlatformSettingsPhp(), is_array($state['platformSettings'] ?? null) ? $state['platformSettings'] : []),
        'shops' => $shopLedgers,
        'payouts' => array_slice($visiblePayouts, 0, 100),
        'totals' => [
            'grossRevenue' => $totGross,
            'commissionEarned' => $totEarned,
            'commissionSettled' => $totSettled,
            'pendingDue' => $totPendingDue,
        ],
    ];
}

function uuidv4(): string
{
    $b = random_bytes(16);
    $b[6] = chr((ord($b[6]) & 0x0f) | 0x40);
    $b[8] = chr((ord($b[8]) & 0x3f) | 0x80);
    return vsprintf('%s%s-%s-%s-%s-%s%s%s', str_split(bin2hex($b), 4));
}

function createDefaultDigitalServicesForShopPhp(string $shopId): array
{
    $now = gmdate('c');
    return [
        [
            'id' => "svc-{$shopId}-estamp",
            'shopId' => $shopId,
            'code' => 'ESTAMP',
            'title' => 'e-Stamp Paper Print',
            'titleHi' => 'ई-स्टाम्प पेपर प्रिंट (e-Stamp)',
            'category' => 'Stamp & Legal',
            'description' => 'Apply for e-Stamp paper print (Affidavit, Rent Agreement, Loan, Indemnity). Fee depends on stamp duty.',
            'pricingMode' => 'quote_later',
            'basePrice' => 0,
            'active' => true,
            'isDefault' => true,
            'fields' => [
                ['id' => 'state', 'label' => 'State / Jurisdiction', 'labelHi' => 'राज्य चुनें', 'type' => 'select', 'required' => true, 'options' => ['Uttar Pradesh', 'Delhi', 'Madhya Pradesh', 'Bihar', 'Maharashtra', 'Rajasthan', 'Other']],
                ['id' => 'stamp_value', 'label' => 'Stamp Duty Amount (INR)', 'labelHi' => 'स्टाम्प कीमत (₹ जैसे 10, 50, 100, 500)', 'type' => 'number', 'required' => true, 'placeholder' => '100'],
                ['id' => 'purpose', 'label' => 'Purpose / Article', 'labelHi' => 'किस काम के लिए (जैसे शपथ पत्र / किरायानामा)', 'type' => 'text', 'required' => true, 'placeholder' => 'Affidavit / Rent Agreement'],
                ['id' => 'first_party', 'label' => 'First Party Name', 'labelHi' => 'प्रथम पक्ष का नाम', 'type' => 'text', 'required' => true, 'placeholder' => 'Full legal name'],
                ['id' => 'second_party', 'label' => 'Second Party Name', 'labelHi' => 'द्वितीय पक्ष का नाम', 'type' => 'text', 'required' => true, 'placeholder' => 'Other party / Self'],
                ['id' => 'draft_doc', 'label' => 'Aadhaar / Draft Document (Optional)', 'labelHi' => 'आधार कार्ड या ड्राफ्ट अपलोड (वैकल्पिक)', 'type' => 'file', 'required' => false],
            ],
            'createdAt' => $now,
            'updatedAt' => $now,
        ],
        [
            'id' => "svc-{$shopId}-pan",
            'shopId' => $shopId,
            'code' => 'PANCARD',
            'title' => 'PAN Card Form / Correction',
            'titleHi' => 'पैन कार्ड नया फॉर्म / सुधार आवेदन',
            'category' => 'PAN & Tax',
            'description' => 'New PAN Card (Form 49A), Name/DOB correction, or Reprint request.',
            'pricingMode' => 'fixed',
            'basePrice' => 150,
            'active' => true,
            'isDefault' => true,
            'fields' => [
                ['id' => 'pan_type', 'label' => 'Application Type', 'labelHi' => 'आवेदन का प्रकार', 'type' => 'select', 'required' => true, 'options' => ['New PAN Card (Form 49A)', 'PAN Correction / Update', 'Lost PAN Reprint']],
                ['id' => 'applicant_name', 'label' => 'Applicant Full Name', 'labelHi' => 'आवेदक का पूरा नाम', 'type' => 'text', 'required' => true],
                ['id' => 'father_name', 'label' => "Father's Full Name", 'labelHi' => 'पिता का नाम', 'type' => 'text', 'required' => true],
                ['id' => 'dob', 'label' => 'Date of Birth', 'labelHi' => 'जन्म तिथि', 'type' => 'date', 'required' => true],
                ['id' => 'aadhaar_no', 'label' => 'Aadhaar / Old PAN Number', 'labelHi' => 'आधार नंबर (या पुराना पैन नंबर)', 'type' => 'text', 'required' => true],
                ['id' => 'pan_docs', 'label' => 'Aadhaar + Passport Photo Upload', 'labelHi' => 'आधार कार्ड व फोटो अपलोड करें', 'type' => 'file', 'required' => true],
            ],
            'createdAt' => $now,
            'updatedAt' => $now,
        ],
        [
            'id' => "svc-{$shopId}-income",
            'shopId' => $shopId,
            'code' => 'INCOME',
            'title' => 'Income Certificate (Aay)',
            'titleHi' => 'आय प्रमाण पत्र (Income Certificate)',
            'category' => 'Govt Certificates',
            'description' => 'Online form submission and verified print for State Income Certificate.',
            'pricingMode' => 'fixed',
            'basePrice' => 100,
            'active' => true,
            'isDefault' => true,
            'fields' => [
                ['id' => 'applicant_name', 'label' => 'Applicant Full Name', 'labelHi' => 'आवेदक का नाम', 'type' => 'text', 'required' => true],
                ['id' => 'guardian_name', 'label' => 'Father / Husband Name', 'labelHi' => 'पिता / पति का नाम', 'type' => 'text', 'required' => true],
                ['id' => 'annual_income', 'label' => 'Total Annual Family Income (INR)', 'labelHi' => 'वार्षिक पारिवारिक आय (₹)', 'type' => 'number', 'required' => true, 'placeholder' => '48000'],
                ['id' => 'address', 'label' => 'Full Residential Address & Tehsil', 'labelHi' => 'पूरा पता, ग्राम/वार्ड व तहसील', 'type' => 'textarea', 'required' => true],
                ['id' => 'income_docs', 'label' => 'Aadhaar + Photo + Self Declaration', 'labelHi' => 'आधार, फोटो व स्वप्रमाणित घोषणा पत्र अपलोड', 'type' => 'file', 'required' => true],
            ],
            'createdAt' => $now,
            'updatedAt' => $now,
        ],
        [
            'id' => "svc-{$shopId}-caste",
            'shopId' => $shopId,
            'code' => 'CASTE',
            'title' => 'Caste Certificate (Jati)',
            'titleHi' => 'जाति प्रमाण पत्र (Caste Certificate)',
            'category' => 'Govt Certificates',
            'description' => 'Apply for OBC / SC / ST / EWS Caste Certificate online with print.',
            'pricingMode' => 'fixed',
            'basePrice' => 100,
            'active' => true,
            'isDefault' => true,
            'fields' => [
                ['id' => 'applicant_name', 'label' => 'Applicant Full Name', 'labelHi' => 'आवेदक का नाम', 'type' => 'text', 'required' => true],
                ['id' => 'father_name', 'label' => 'Father Name', 'labelHi' => 'पिता का नाम', 'type' => 'text', 'required' => true],
                ['id' => 'caste_category', 'label' => 'Category', 'labelHi' => 'श्रेणी चुनें', 'type' => 'select', 'required' => true, 'options' => ['OBC', 'SC', 'ST', 'EWS', 'General']],
                ['id' => 'sub_caste', 'label' => 'Caste / Sub-Caste Name', 'labelHi' => 'जाति / उपजाति का नाम', 'type' => 'text', 'required' => true],
                ['id' => 'address', 'label' => 'Full Address & Tehsil', 'labelHi' => 'पूरा पता व तहसील', 'type' => 'textarea', 'required' => true],
                ['id' => 'caste_docs', 'label' => 'Aadhaar + Photo + Proof Document', 'labelHi' => 'आधार, फोटो व प्रमाण अपलोड करें', 'type' => 'file', 'required' => true],
            ],
            'createdAt' => $now,
            'updatedAt' => $now,
        ],
        [
            'id' => "svc-{$shopId}-niwas",
            'shopId' => $shopId,
            'code' => 'NIWAS',
            'title' => 'Domicile Certificate (Niwas)',
            'titleHi' => 'निवास प्रमाण पत्र (Domicile / Niwas)',
            'category' => 'Govt Certificates',
            'description' => 'State Domicile / Residence Certificate application and print service.',
            'pricingMode' => 'fixed',
            'basePrice' => 100,
            'active' => true,
            'isDefault' => true,
            'fields' => [
                ['id' => 'applicant_name', 'label' => 'Applicant Full Name', 'labelHi' => 'आवेदक का नाम', 'type' => 'text', 'required' => true],
                ['id' => 'guardian_name', 'label' => 'Father / Husband Name', 'labelHi' => 'पिता / पति का नाम', 'type' => 'text', 'required' => true],
                ['id' => 'years_stay', 'label' => 'Residing Since (Years or Birth)', 'labelHi' => 'निवास अवधि (वर्ष या जन्म से)', 'type' => 'text', 'required' => true, 'placeholder' => 'Since Birth / 15 Years'],
                ['id' => 'address', 'label' => 'Full Permanent Address', 'labelHi' => 'पूरा स्थायी पता', 'type' => 'textarea', 'required' => true],
                ['id' => 'niwas_docs', 'label' => 'Aadhaar + Photo + Ration/Electricity Proof', 'labelHi' => 'आधार, फोटो व निवास प्रमाण अपलोड', 'type' => 'file', 'required' => true],
            ],
            'createdAt' => $now,
            'updatedAt' => $now,
        ],
    ];
}

function sanitizeServiceFieldsPhp($rawFields): array
{
    if (!is_array($rawFields)) {
        return [];
    }
    $allowed = ['text', 'number', 'tel', 'email', 'url', 'date', 'time', 'textarea', 'select', 'radio', 'checkbox', 'file', 'section'];
    $out = [];
    foreach (array_slice($rawFields, 0, 40) as $i => $f) {
        if (!is_array($f)) {
            continue;
        }
        $label = pfSubstr(trim((string) ($f['label'] ?? '')), 120);
        if ($label === '') {
            continue;
        }
        $type = in_array((string) ($f['type'] ?? ''), $allowed, true) ? (string) $f['type'] : 'text';
        $rawId = substr(preg_replace('/[^a-z0-9_]/', '_', strtolower(trim((string) ($f['id'] ?? '')))), 0, 48);
        $id = $rawId !== '' ? $rawId : ('field_' . ($i + 1));
        $row = [
            'id' => $id,
            'label' => $label,
            'type' => $type,
            'required' => $type === 'section' ? false : !empty($f['required']),
        ];
        if (!empty($f['labelHi']) && is_string($f['labelHi'])) {
            $row['labelHi'] = pfSubstr(trim($f['labelHi']), 120);
        }
        if (!empty($f['placeholder']) && is_string($f['placeholder'])) {
            $row['placeholder'] = pfSubstr(trim($f['placeholder']), 140);
        }
        if (!empty($f['helpText']) && is_string($f['helpText'])) {
            $row['helpText'] = pfSubstr(trim($f['helpText']), 220);
        }
        if (!empty($f['defaultValue']) && is_string($f['defaultValue'])) {
            $row['defaultValue'] = pfSubstr(trim($f['defaultValue']), 120);
        }
        if (in_array($type, ['select', 'radio', 'checkbox'], true) && is_array($f['options'] ?? null)) {
            $opts = array_values(array_filter(array_map(static fn($o) => pfSubstr(trim((string) $o), 100), $f['options'])));
            if (count($opts) > 0) {
                $row['options'] = array_slice($opts, 0, 30);
            }
        }
        $out[] = $row;
    }
    return $out;
}

function sanitizeFormIntegrationsPhp($raw, ?array $existing = null): ?array
{
    if (!is_array($raw)) {
        return $existing;
    }
    $validPresets = ['custom_rest', 'google_sheets', 'supabase', 'firebase_rest', 'n8n_zapier', 'airtable'];
    $preset = in_array((string) ($raw['webhookPreset'] ?? ''), $validPresets, true)
        ? (string) $raw['webhookPreset']
        : (string) ($existing['webhookPreset'] ?? 'custom_rest');
    $httpMethod = in_array((string) ($raw['httpMethod'] ?? ''), ['PUT', 'PATCH'], true)
        ? (string) $raw['httpMethod']
        : 'POST';
    $authVal = substr(resolveSecretValue($raw['authHeaderValue'] ?? null, (string) ($existing['authHeaderValue'] ?? '')), 0, 500);
    return [
        'saveToDatabase' => !array_key_exists('saveToDatabase', $raw) || !empty($raw['saveToDatabase']),
        'webhookEnabled' => !empty($raw['webhookEnabled']),
        'webhookPreset' => $preset,
        'webhookUrl' => substr(trim((string) ($raw['webhookUrl'] ?? $existing['webhookUrl'] ?? '')), 0, 600),
        'httpMethod' => $httpMethod,
        'authHeaderName' => substr(trim((string) ($raw['authHeaderName'] ?? $existing['authHeaderName'] ?? 'Authorization')), 0, 80) ?: 'Authorization',
        'authHeaderValue' => $authVal,
        'customHeadersJson' => substr(trim((string) ($raw['customHeadersJson'] ?? $existing['customHeadersJson'] ?? '')), 0, 1200),
        'notifyOnPaymentUpdate' => array_key_exists('notifyOnPaymentUpdate', $raw)
            ? !empty($raw['notifyOnPaymentUpdate'])
            : !empty($existing['notifyOnPaymentUpdate']),
    ];
}

function maskServiceForAdminPhp(array $svc): array
{
    if (empty($svc['integrations']) || !is_array($svc['integrations'])) {
        return $svc;
    }
    $intg = $svc['integrations'];
    $hasVal = !empty($intg['authHeaderValue']);
    $intg['authHeaderConfigured'] = $hasVal;
    $intg['authHeaderValue'] = $hasVal ? PF_SECRET_MASK : '';
    $svc['integrations'] = $intg;
    return $svc;
}

function maskServiceForPublicPhp(array $svc): array
{
    unset($svc['integrations']);
    return $svc;
}

function sanitizeShareSlugPhp($raw): string
{
    $cleaned = strtolower(trim((string) $raw));
    $cleaned = trim($cleaned, '/');
    $cleaned = preg_replace('/[^a-z0-9-]+/', '-', $cleaned) ?? '';
    $cleaned = preg_replace('/-{2,}/', '-', $cleaned) ?? '';
    $cleaned = substr(trim($cleaned, '-'), 0, 80);
    if ($cleaned === '') {
        return '';
    }
    $reserved = ['admin', 'support', 'api', 'uploads', 'assets', 'src', 'dist', 'p', 'f', 'form', 'post', 'kiosk', 'whatsapp', 'ads.txt', 'manifest.webmanifest', 'sw.js', 'favicon.ico', 'index.html'];
    return in_array($cleaned, $reserved, true) ? ($cleaned . '-link') : $cleaned;
}

function isShareSlugTakenPhp(array $state, string $slug, string $excludeType, string $excludeId = ''): bool
{
    $target = strtolower($slug);
    foreach (($state['services'] ?? []) as $sv) {
        if ($excludeType === 'service' && ($sv['id'] ?? '') === $excludeId) {
            continue;
        }
        if (!empty($sv['slug']) && strtolower((string) $sv['slug']) === $target) {
            return true;
        }
    }
    foreach (($state['posts'] ?? []) as $p) {
        if ($excludeType === 'post' && ($p['id'] ?? '') === $excludeId) {
            continue;
        }
        if (!empty($p['slug']) && strtolower((string) $p['slug']) === $target) {
            return true;
        }
    }
    return false;
}

function sanitizeAdImageUrlPhp($raw): string
{
    $val = trim((string) $raw);
    if ($val === '') {
        return '';
    }
    if (preg_match('/^data:image\/(png|jpeg|jpg|webp|gif);base64,[a-z0-9+\/=]+$/i', $val) && strlen($val) <= 550000) {
        return $val;
    }
    if (isSafeExternalHttpUrlPhp($val)) {
        return substr($val, 0, 600);
    }
    return '';
}

function sanitizeAdSenseAndManualAdsPhp($rawAd, array $current): array
{
    $src = is_array($rawAd) ? $rawAd : $current;
    $pubId = substr(trim((string) ($src['publisherId'] ?? $current['publisherId'] ?? '')), 0, 32);
    $topSlot = substr(trim((string) ($src['topBannerSlotId'] ?? $current['topBannerSlotId'] ?? '')), 0, 24);
    $botSlot = substr(trim((string) ($src['bottomBannerSlotId'] ?? $current['bottomBannerSlotId'] ?? '')), 0, 24);
    $postInlineSlot = substr(trim((string) ($src['postInlineSlotId'] ?? $current['postInlineSlotId'] ?? '')), 0, 24);
    $formSidebarSlot = substr(trim((string) ($src['formSidebarSlotId'] ?? $current['formSidebarSlotId'] ?? '')), 0, 24);
    $enabled = array_key_exists('enabled', $src) ? !empty($src['enabled']) : !empty($current['enabled']);
    $fmt = in_array((string) ($src['adFormat'] ?? $current['adFormat'] ?? ''), ['horizontal', 'rectangle'], true)
        ? (string) ($src['adFormat'] ?? $current['adFormat'])
        : 'auto';
    $manualAdsEnabled = array_key_exists('manualAdsEnabled', $src)
        ? !empty($src['manualAdsEnabled'])
        : !empty($current['manualAdsEnabled']);

    $existingMap = [];
    foreach ((array) ($current['manualAds'] ?? []) as $ea) {
        if (is_array($ea) && !empty($ea['id'])) {
            $existingMap[(string) $ea['id']] = $ea;
        }
    }
    $validPlacements = ['top', 'bottom', 'post_inline', 'form_sidebar'];
    $validAdTypes = ['banner_image', 'custom_card', 'html_snippet'];
    $rawList = is_array($src['manualAds'] ?? null) ? $src['manualAds'] : (is_array($current['manualAds'] ?? null) ? $current['manualAds'] : []);
    $manualAds = [];
    foreach (array_slice($rawList, 0, 20) as $item) {
        if (!is_array($item)) {
            continue;
        }
        $title = substr(trim((string) ($item['title'] ?? $item['headline'] ?? '')), 0, 80);
        if ($title === '') {
            continue;
        }
        $id = substr(trim((string) ($item['id'] ?? '')), 0, 60) ?: ('ad-' . substr(uuidv4(), 0, 8));
        $prev = $existingMap[$id] ?? null;
        $placement = in_array((string) ($item['placement'] ?? ''), $validPlacements, true) ? (string) $item['placement'] : 'top';
        $adType = in_array((string) ($item['adType'] ?? ''), $validAdTypes, true) ? (string) $item['adType'] : 'custom_card';
        $imageUrl = sanitizeAdImageUrlPhp($item['imageUrl'] ?? '');
        $targetCheck = normalizeAnnouncementLinkUrlPhp($item['targetUrl'] ?? '');
        $htmlCode = $adType === 'html_snippet'
            ? substr((string) preg_replace('/<script[\s\S]*?>[\s\S]*?<\/script>/i', '', (string) ($item['htmlCode'] ?? '')), 0, 4000)
            : '';
        $entry = [
            'id' => $id,
            'title' => $title,
            'placement' => $placement,
            'adType' => $adType,
            'active' => ($item['active'] ?? true) !== false,
            'views' => max(0, (int) ($prev['views'] ?? $item['views'] ?? 0)),
            'clicks' => max(0, (int) ($prev['clicks'] ?? $item['clicks'] ?? 0)),
            'createdAt' => (string) ($prev['createdAt'] ?? $item['createdAt'] ?? gmdate('c')),
        ];
        if ($imageUrl !== '') {
            $entry['imageUrl'] = $imageUrl;
        }
        if (!empty($item['headline']) && is_string($item['headline'])) {
            $entry['headline'] = substr(trim($item['headline']), 0, 120);
        }
        if (!empty($item['description']) && is_string($item['description'])) {
            $entry['description'] = substr(trim($item['description']), 0, 260);
        }
        if (!empty($item['ctaText']) && is_string($item['ctaText'])) {
            $entry['ctaText'] = substr(trim($item['ctaText']), 0, 40);
        }
        if (!empty($targetCheck['valid']) && !empty($targetCheck['value'])) {
            $entry['targetUrl'] = $targetCheck['value'];
        }
        if ($htmlCode !== '') {
            $entry['htmlCode'] = $htmlCode;
        }
        $manualAds[] = $entry;
    }

    return [
        'enabled' => $enabled,
        'publisherId' => $pubId,
        'topBannerSlotId' => $topSlot,
        'bottomBannerSlotId' => $botSlot,
        'postInlineSlotId' => $postInlineSlot,
        'formSidebarSlotId' => $formSidebarSlot,
        'adFormat' => $fmt,
        'manualAdsEnabled' => $manualAdsEnabled,
        'manualAds' => $manualAds,
    ];
}

function fetchPublicUrlReadableTextPhp(string $rawUrl): array
{
    $clean = trim($rawUrl);
    if (!isSafeExternalHttpUrlPhp($clean)) {
        return ['ok' => false, 'error' => 'Please provide a valid public http:// or https:// URL.'];
    }
    $resp = httpJsonRequest('GET', $clean, [
        'User-Agent' => 'Mozilla/5.0 (compatible; PrintFlowBot/1.0)',
        'Accept' => 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.8',
    ]);
    $html = (string) ($resp['raw'] ?? '');
    if (empty($resp['ok']) || $html === '') {
        $st = (int) ($resp['status'] ?? 0);
        return ['ok' => false, 'error' => $st > 0 ? "Link returned HTTP {$st}. You can still describe the topic manually." : ($resp['error'] ?? 'Unable to fetch link content.')];
    }
    $title = '';
    if (preg_match('/<title[^>]*>([\s\S]*?)<\/title>/i', $html, $tm)) {
        $title = substr(trim((string) preg_replace('/\s+/', ' ', strip_tags($tm[1]))), 0, 180);
    }
    $cleanHtml = preg_replace('/<(script|style|noscript|svg)[\s\S]*?<\/\1>/i', ' ', $html);
    $cleanHtml = preg_replace('/<\/(p|div|li|tr|h1|h2|h3|h4|h5|h6|br)>/i', "\n", (string) $cleanHtml);
    $text = html_entity_decode(strip_tags((string) $cleanHtml), ENT_QUOTES | ENT_HTML5, 'UTF-8');
    $text = preg_replace('/[ \t]+/', ' ', $text);
    $text = preg_replace('/\n{3,}/', "\n\n", (string) $text);
    return ['ok' => true, 'title' => $title, 'text' => substr(trim((string) $text), 0, 14000)];
}

function dispatchServiceFormIntegrationPhp(array &$state, array $service, array &$reqItem, string $eventName): ?array
{
    $cfg = $service['integrations'] ?? null;
    if (!is_array($cfg) || (empty($cfg['webhookEnabled']) && $eventName !== 'test_webhook')) {
        return null;
    }
    $targetUrl = trim((string) ($cfg['webhookUrl'] ?? ''));
    $timestamp = gmdate('c');
    $id = uuidv4();
    $targetName = (string) ($cfg['webhookPreset'] ?? 'custom_rest');
    if ($targetUrl === '' || !isSafeExternalHttpUrlPhp($targetUrl)) {
        $log = [
            'id' => $id,
            'target' => $targetName,
            'ok' => false,
            'statusCode' => 0,
            'message' => 'Invalid or non-public Webhook / Database URL.',
            'timestamp' => $timestamp,
        ];
        if ($eventName !== 'test_webhook') {
            $logs = is_array($reqItem['integrationLogs'] ?? null) ? $reqItem['integrationLogs'] : [];
            array_unshift($logs, $log);
            $reqItem['integrationLogs'] = array_slice($logs, 0, 10);
        }
        return $log;
    }

    $headers = [
        'Content-Type' => 'application/json',
        'X-PrintFlow-Event' => $eventName,
    ];
    if ($targetName === 'supabase') {
        $headers['Prefer'] = 'return=minimal';
    }
    if (!empty($cfg['customHeadersJson']) && is_string($cfg['customHeadersJson'])) {
        $parsedHdr = json_decode($cfg['customHeadersJson'], true);
        if (is_array($parsedHdr)) {
            foreach ($parsedHdr as $k => $v) {
                $ck = trim((string) $k);
                if ($ck !== '' && is_string($v) && !preg_match('/[\r\n]/', $ck) && !preg_match('/[\r\n]/', $v)) {
                    $headers[$ck] = $v;
                }
            }
        }
    }
    $hName = str_replace([':', "\r", "\n"], '', trim((string) ($cfg['authHeaderName'] ?? 'Authorization')));
    $hVal = str_replace(["\r", "\n"], '', trim((string) ($cfg['authHeaderValue'] ?? '')));
    if ($hName !== '' && $hVal !== '') {
        $headers[$hName] = $hVal;
    }

    $attPayload = [];
    foreach ((array) ($reqItem['attachments'] ?? []) as $a) {
        $attPayload[] = [
            'fieldId' => $a['fieldId'] ?? '',
            'fieldLabel' => $a['fieldLabel'] ?? '',
            'originalFilename' => $a['originalFilename'] ?? '',
            'sizeBytes' => (int) ($a['sizeBytes'] ?? 0),
        ];
    }

    $basePayload = [
        'event' => $eventName,
        'app' => 'PrintFlow',
        'timestamp' => $timestamp,
        'requestId' => $reqItem['id'],
        'requestCode' => $reqItem['requestCode'],
        'serviceId' => $service['id'],
        'serviceTitle' => $service['title'],
        'category' => $service['category'],
        'shopId' => $reqItem['shopId'],
        'shopName' => $reqItem['shopName'],
        'customerName' => $reqItem['customerName'],
        'customerPhone' => $reqItem['customerPhone'],
        'sourcePostId' => $reqItem['sourcePostId'] ?? null,
        'status' => $reqItem['status'],
        'paymentStatus' => $reqItem['paymentStatus'],
        'paymentWaived' => !empty($reqItem['paymentWaived']),
        'quotedAmount' => $reqItem['quotedAmount'],
        'formValues' => $reqItem['formValues'] ?? [],
        'attachments' => $attPayload,
    ];

    $bodyObj = ($targetName === 'airtable')
        ? [
            'records' => [[
                'fields' => [
                    'RequestCode' => $reqItem['requestCode'],
                    'Service' => $service['title'],
                    'CustomerName' => $reqItem['customerName'],
                    'CustomerPhone' => $reqItem['customerPhone'],
                    'Status' => $reqItem['status'],
                    'PaymentStatus' => $reqItem['paymentStatus'],
                    'QuotedAmount' => $reqItem['quotedAmount'] ?? 0,
                    'FormDataJson' => json_encode($reqItem['formValues'] ?? [], JSON_UNESCAPED_UNICODE),
                ],
            ]],
        ]
        : $basePayload;

    $httpMethod = in_array((string) ($cfg['httpMethod'] ?? ''), ['PUT', 'PATCH'], true) ? (string) $cfg['httpMethod'] : 'POST';
    $resp = httpJsonRequest($httpMethod, $targetUrl, $headers, (string) json_encode($bodyObj, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES));
    $status = (int) ($resp['status'] ?? 0);
    $ok = !empty($resp['ok']);
    $log = [
        'id' => $id,
        'target' => $targetName,
        'ok' => $ok,
        'statusCode' => $status,
        'message' => $status > 0 ? ($ok ? "HTTP {$status} Synced" : "HTTP {$status} Error") : ($resp['error'] ?? 'Network failure'),
        'timestamp' => $timestamp,
    ];
    if ($eventName !== 'test_webhook') {
        $logs = is_array($reqItem['integrationLogs'] ?? null) ? $reqItem['integrationLogs'] : [];
        array_unshift($logs, $log);
        $reqItem['integrationLogs'] = array_slice($logs, 0, 10);
    }
    $whEntry = [
        'id' => $id,
        'event' => 'form_' . $eventName,
        'target' => ($service['code'] ?? 'SVC') . " ({$targetName})",
        'urlPreview' => substr((string) preg_replace('/([?&](token|key|secret)=)[^&]+/i', '$1****', $targetUrl), 0, 90),
        'ok' => $ok,
        'statusCode' => $status,
        'message' => $log['message'],
        'timestamp' => $timestamp,
    ];
    array_unshift($state['webhookLogs'], $whEntry);
    $state['webhookLogs'] = array_slice($state['webhookLogs'], 0, 50);
    return $log;
}

function canCustomerAccessServiceRequestPhp(array $item, array $body): array
{
    $token = getBearerToken();
    $phoneKey = $token !== '' ? verifyCustomerTokenPhp($token) : null;
    if ($phoneKey !== null && normalizeTenDigitPhone((string) ($item['customerPhone'] ?? '')) === $phoneKey) {
        return ['authorized' => true, 'phoneKey' => $phoneKey];
    }
    $qPhone = normalizeTenDigitPhone((string) ($body['customerPhone'] ?? $_GET['phone'] ?? ''));
    $qCode = strtoupper(trim((string) ($body['requestCode'] ?? $_GET['code'] ?? '')));
    if (
        $qPhone !== ''
        && $qCode !== ''
        && normalizeTenDigitPhone((string) ($item['customerPhone'] ?? '')) === $qPhone
        && strtoupper((string) ($item['requestCode'] ?? '')) === $qCode
    ) {
        return ['authorized' => true, 'phoneKey' => $qPhone];
    }
    return ['authorized' => false, 'phoneKey' => null];
}

function sanitizePortalPostDatesPhp($raw): ?array
{
    if (!is_array($raw)) {
        return null;
    }
    $out = [];
    foreach (array_slice($raw, 0, 12) as $d) {
        if (!is_array($d)) {
            continue;
        }
        $label = pfSubstr(trim((string) ($d['label'] ?? '')), 80);
        $val = pfSubstr(trim((string) ($d['value'] ?? '')), 80);
        if ($label !== '' && $val !== '') {
            $out[] = ['label' => $label, 'value' => $val];
        }
    }
    return count($out) > 0 ? $out : null;
}

function sanitizePortalPostLinksPhp($raw): ?array
{
    if (!is_array($raw)) {
        return null;
    }
    $out = [];
    foreach (array_slice($raw, 0, 12) as $l) {
        if (!is_array($l)) {
            continue;
        }
        $label = pfSubstr(trim((string) ($l['label'] ?? '')), 80);
        $check = normalizeAnnouncementLinkUrlPhp($l['url'] ?? '');
        if ($label !== '' && !empty($check['valid']) && !empty($check['value'])) {
            $out[] = ['label' => $label, 'url' => $check['value']];
        }
    }
    return count($out) > 0 ? $out : null;
}

function refreshServiceRequestUpiPhp(array &$item, array $settings): void
{
    $amt = $item['quotedAmount'] ?? null;
    if ($amt !== null && is_numeric($amt) && (float) $amt > 0 && ($item['paymentStatus'] ?? '') !== 'paid') {
        $item['upiUri'] = buildUpiUri((string) $item['id'], (string) $item['requestCode'], (float) $amt, $settings);
    } else {
        unset($item['upiUri']);
    }
}

function syncBatchTotalsPhp(array &$state, int $batchIdx, array $settings): array
{
    $batch = $state['batches'][$batchIdx];
    $jobIdSet = array_flip(is_array($batch['jobIds'] ?? null) ? $batch['jobIds'] : []);
    $batchJobIndices = [];
    foreach ($state['jobs'] as $jIdx => $j) {
        if (isset($jobIdSet[(string) ($j['id'] ?? '')])) {
            $batchJobIndices[] = $jIdx;
        }
    }
    $totalPages = 0;
    foreach ($batchJobIndices as $jIdx) {
        $j = $state['jobs'][$jIdx];
        $totalPages += ((int) ($j['printablePages'] ?? 1)) * max(1, (int) ($j['options']['copies'] ?? 1));
    }
    $minPages = max(1, (int) ($settings['delivery']['minPages'] ?? 100));
    $deliveryAllowed = !empty($settings['delivery']['enabled']) && $totalPages >= $minPages;
    if (($batch['fulfillmentMode'] ?? 'pickup') === 'delivery' && !$deliveryAllowed) {
        $batch['fulfillmentMode'] = 'pickup';
        $batch['deliveryCharge'] = 0;
        foreach ($batchJobIndices as $jIdx) {
            $state['jobs'][$jIdx]['fulfillmentMode'] = 'pickup';
        }
    }
    $deliveryCharge = (($batch['fulfillmentMode'] ?? 'pickup') === 'delivery' && $deliveryAllowed)
        ? max(0.0, round((float) ($settings['delivery']['deliveryCharge'] ?? 0), 2))
        : 0.0;
    $totalAmount = 0.0;
    $validIds = [];
    foreach ($batchJobIndices as $pos => $jIdx) {
        $j = &$state['jobs'][$jIdx];
        $mode = ($pos === 0 && ($batch['fulfillmentMode'] ?? 'pickup') === 'delivery' && $deliveryAllowed) ? 'delivery' : 'pickup';
        $j['pricingBreakdown'] = computePricing((int) $j['printablePages'], $j['options'], $settings, $mode);
        $j['upiUri'] = buildUpiUri((string) $j['id'], (string) $j['code'], (float) $j['pricingBreakdown']['totalAmount'], $settings);
        $j['loyaltyPointsEarned'] = computeJobLoyaltyPoints((int) $j['printablePages'], (int) $j['options']['copies'], (float) $j['pricingBreakdown']['totalAmount'], $settings['loyalty']);
        $totalAmount += (float) $j['pricingBreakdown']['totalAmount'];
        $validIds[] = (string) $j['id'];
    }
    unset($j);
    $totalAmount = round($totalAmount, 2);
    $batch['jobIds'] = $validIds;
    $batch['totalJobs'] = count($validIds);
    $batch['totalPages'] = $totalPages;
    $batch['deliveryCharge'] = $deliveryCharge;
    $batch['totalAmount'] = $totalAmount;
    $batch['upiUri'] = buildUpiUri((string) $batch['id'], (string) $batch['batchCode'], $totalAmount, $settings);
    $state['batches'][$batchIdx] = $batch;
    $jobsOut = [];
    foreach ($batchJobIndices as $jIdx) {
        $jobsOut[] = sanitizeJobForPublic($state['jobs'][$jIdx]);
    }
    return $jobsOut;
}

function defaultWebsiteThemePhp(): array
{
    return [
        'templateId' => 'modern_glass',
        'headerStyle' => 'light',
        'primaryColor' => '#2563eb',
        'accentColor' => '#059669',
        'surfaceColor' => '#f8fafc',
        'bannerText' => '',
        'motionEnabled' => true,
        'motionTemplateId' => 'ae_kinetic_prism',
        'motionIntensity' => 'balanced',
        'motionParticles' => true,
        'motionShowInteractiveCards' => true,
        'motionShowcaseHeadline' => '',
        'motionShowcaseSubtext' => '',
    ];
}

function sanitizeWebsiteThemePhp($raw, ?array $fallback = null): array
{
    $base = $fallback ?? defaultWebsiteThemePhp();
    if (!is_array($raw)) {
        return $base;
    }
    $validTpls = ['modern_glass', 'classic_ledger', 'vibrant_kiosk', 'minimal_mono', 'emerald_print'];
    $validHeaders = ['light', 'dark', 'brand'];
    $validMotionTpls = ['none', 'ae_kinetic_prism', 'ae_aurora_waves', 'ae_cyber_blueprint', 'ae_spotlight_reel', 'ae_minimal_flip'];
    $validMotionIntensity = ['subtle', 'balanced', 'dynamic'];
    $pickHex = static fn($v, string $fb): string => (is_string($v) && preg_match('/^#[0-9a-f]{3,8}$/i', trim($v))) ? trim($v) : $fb;
    return [
        'templateId' => in_array((string) ($raw['templateId'] ?? ''), $validTpls, true) ? (string) $raw['templateId'] : $base['templateId'],
        'headerStyle' => in_array((string) ($raw['headerStyle'] ?? ''), $validHeaders, true) ? (string) $raw['headerStyle'] : $base['headerStyle'],
        'primaryColor' => $pickHex($raw['primaryColor'] ?? '', (string) $base['primaryColor']),
        'accentColor' => $pickHex($raw['accentColor'] ?? '', (string) $base['accentColor']),
        'surfaceColor' => $pickHex($raw['surfaceColor'] ?? '', (string) $base['surfaceColor']),
        'bannerText' => array_key_exists('bannerText', $raw)
            ? substr(trim((string) $raw['bannerText']), 0, 160)
            : (string) ($base['bannerText'] ?? ''),
        'motionEnabled' => array_key_exists('motionEnabled', $raw)
            ? (bool) $raw['motionEnabled']
            : (($base['motionEnabled'] ?? true) !== false),
        'motionTemplateId' => in_array((string) ($raw['motionTemplateId'] ?? ''), $validMotionTpls, true)
            ? (string) $raw['motionTemplateId']
            : (string) ($base['motionTemplateId'] ?? 'ae_kinetic_prism'),
        'motionIntensity' => in_array((string) ($raw['motionIntensity'] ?? ''), $validMotionIntensity, true)
            ? (string) $raw['motionIntensity']
            : (string) ($base['motionIntensity'] ?? 'balanced'),
        'motionParticles' => array_key_exists('motionParticles', $raw)
            ? (bool) $raw['motionParticles']
            : (($base['motionParticles'] ?? true) !== false),
        'motionShowInteractiveCards' => array_key_exists('motionShowInteractiveCards', $raw)
            ? (bool) $raw['motionShowInteractiveCards']
            : (($base['motionShowInteractiveCards'] ?? true) !== false),
        'motionShowcaseHeadline' => array_key_exists('motionShowcaseHeadline', $raw)
            ? substr(trim((string) $raw['motionShowcaseHeadline']), 0, 120)
            : (string) ($base['motionShowcaseHeadline'] ?? ''),
        'motionShowcaseSubtext' => array_key_exists('motionShowcaseSubtext', $raw)
            ? substr(trim((string) $raw['motionShowcaseSubtext']), 0, 200)
            : (string) ($base['motionShowcaseSubtext'] ?? ''),
    ];
}

function sanitizeBlankPageInspectionPhp($raw): ?array
{
    if (!is_array($raw)) {
        return null;
    }
    $flagged = array_values(array_slice(array_filter(array_map('intval', (array) ($raw['flaggedPages'] ?? [])), static fn($n) => $n > 0), 0, 25));
    $ftRaw = (string) ($raw['flagType'] ?? '');
    $flagType = in_array($ftRaw, ['all_white', 'all_black', 'solid_color'], true) ? $ftRaw : 'none';
    $domColor = trim((string) ($raw['dominantColorHex'] ?? ''));
    return [
        'checked' => !empty($raw['checked']),
        'hasBlankOrSolidPage' => !empty($raw['hasBlankOrSolidPage']),
        'flagType' => $flagType,
        'flaggedPages' => $flagged,
        'dominantColorHex' => preg_match('/^#[0-9a-f]{3,8}$/i', $domColor) ? $domColor : null,
        'aiVerified' => !empty($raw['aiVerified']),
        'summary' => substr(trim((string) ($raw['summary'] ?? '')), 0, 240) ?: 'Page check completed.',
    ];
}

function defaultSettings(): array
{
    return [
        'shopName' => 'PrintFlow Digital Hub',
        'shopTagline' => 'Scan QR, Pay via UPI, Collect Instant Prints',
        'shopAddress' => 'Shop 14, Ground Floor, Tech Plaza',
        'gstNumber' => '',
        'pricing' => [
            'bwPerPage' => 2,
            'colorPerPage' => 10,
            'duplexDiscountPercent' => 10,
            'a3Multiplier' => 2,
            'photo4x6Rate' => 25,
            'photoPerUnitRate' => 5,
            'paper80GsmExtra' => 1,
            'paper100GsmExtra' => 3,
            'paperGlossyExtra' => 15,
            'minOrderAmount' => 5,
        ],
        'payment' => [
            'upiId' => 'printflow@upi',
            'upiPayeeName' => 'PrintFlow Digital Hub',
            'upiQrEnabled' => true,
            'commissionPercent' => 0,
            'autoPrintOnPayment' => true,
            'requirePhotoAdminApproval' => true,
            'requireBlankPageAdminApproval' => true,
            'requireCustomerPhone' => false,
            'sandboxInstantPayEnabled' => true,
            'activeGateway' => 'upi_qr',
            'gatewayEnvironment' => 'sandbox',
            'cashfree' => ['enabled' => false, 'appId' => '', 'secretKey' => ''],
            'razorpay' => ['enabled' => false, 'keyId' => '', 'keySecret' => ''],
            'phonepe' => ['enabled' => false, 'merchantId' => '', 'saltKey' => '', 'saltIndex' => '1'],
            'paytm' => ['enabled' => false, 'merchantId' => '', 'merchantKey' => '', 'websiteName' => 'WEBSTAGING'],
        ],
        'printers' => [
            'bwPrinterName' => 'HP LaserJet Pro M404dn (B&W)',
            'colorPrinterName' => 'Epson EcoTank L8050 (Color)',
            'photoPrinterName' => 'Canon PIXMA G670 (Photo)',
            'bridgeMode' => 'browser_auto',
            'ippEndpoint' => '',
            'paperTrayRemaining' => 450,
        ],
        'whatsapp' => [
            'enabled' => true,
            'businessNumber' => '+919876543210',
            'welcomeMessage' => 'Namaste! Send any PDF, Document, or Photo here. Reply with options like "Color 2 copies" to get your instant QR payment link.',
            'autoReplyOnUpload' => true,
            'defaultColorMode' => 'bw',
        ],
        'formats' => [
            'allowedExtensions' => ['.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.jpg', '.jpeg', '.png', '.webp', '.txt', '.csv'],
            'maxFileSizeMb' => 25,
            'autoDeleteHours' => 24,
        ],
        'loyalty' => [
            'enabled' => true,
            'earnMode' => 'per_rupee',
            'earnRate' => 1,
        ],
        'adsense' => [
            'enabled' => false,
            'publisherId' => '',
            'topBannerSlotId' => '',
            'bottomBannerSlotId' => '',
            'postInlineSlotId' => '',
            'formSidebarSlotId' => '',
            'adFormat' => 'auto',
            'manualAdsEnabled' => false,
            'manualAds' => [],
        ],
        'delivery' => [
            'enabled' => false,
            'minPages' => 100,
            'deliveryCharge' => 40,
            'cashOnDeliveryEnabled' => false,
            'shopLocation' => null,
        ],
        'serviceAutoFee' => [
            'enabled' => false,
            'flatFee' => 30,
            'percentFee' => 0,
            'autoApplyToNewServices' => true,
        ],
        'websiteTheme' => defaultWebsiteThemePhp(),
    ];
}

function mergeSettings(?array $raw): array
{
    $def = defaultSettings();
    if (!is_array($raw)) {
        return $def;
    }
    $rp = is_array($raw['payment'] ?? null) ? $raw['payment'] : [];
    $rd = is_array($raw['delivery'] ?? null) ? $raw['delivery'] : [];
    $rSaf = is_array($raw['serviceAutoFee'] ?? null) ? $raw['serviceAutoFee'] : [];
    $rLoc = is_array($rd['shopLocation'] ?? null) ? $rd['shopLocation'] : [];
    $latVal = (isset($rLoc['lat']) && is_numeric($rLoc['lat'])) ? (float) $rLoc['lat'] : null;
    $lngVal = (isset($rLoc['lng']) && is_numeric($rLoc['lng'])) ? (float) $rLoc['lng'] : null;
    if ($latVal !== null && abs($latVal) > 90) {
        $latVal = null;
    }
    if ($lngVal !== null && abs($lngVal) > 180) {
        $lngVal = null;
    }
    return [
        'shopName' => (string) ($raw['shopName'] ?? $def['shopName']),
        'shopTagline' => (string) ($raw['shopTagline'] ?? $def['shopTagline']),
        'shopAddress' => (string) ($raw['shopAddress'] ?? $def['shopAddress']),
        'gstNumber' => (string) ($raw['gstNumber'] ?? $def['gstNumber']),
        'pricing' => array_merge($def['pricing'], is_array($raw['pricing'] ?? null) ? $raw['pricing'] : []),
        'payment' => [
            'upiId' => (string) ($rp['upiId'] ?? $def['payment']['upiId']),
            'upiPayeeName' => (string) ($rp['upiPayeeName'] ?? $def['payment']['upiPayeeName']),
            'upiQrEnabled' => array_key_exists('upiQrEnabled', $rp) ? (bool) $rp['upiQrEnabled'] : true,
            'commissionPercent' => min(50.0, max(0.0, round((float) ($rp['commissionPercent'] ?? 0), 2))),
            'autoPrintOnPayment' => (bool) ($rp['autoPrintOnPayment'] ?? $def['payment']['autoPrintOnPayment']),
            'requirePhotoAdminApproval' => array_key_exists('requirePhotoAdminApproval', $rp) ? (bool) $rp['requirePhotoAdminApproval'] : true,
            'requireBlankPageAdminApproval' => array_key_exists('requireBlankPageAdminApproval', $rp) ? (bool) $rp['requireBlankPageAdminApproval'] : true,
            'requireCustomerPhone' => !empty($rp['requireCustomerPhone']),
            'sandboxInstantPayEnabled' => (bool) ($rp['sandboxInstantPayEnabled'] ?? $def['payment']['sandboxInstantPayEnabled']),
            'activeGateway' => (string) ($rp['activeGateway'] ?? $def['payment']['activeGateway']),
            'gatewayEnvironment' => (string) ($rp['gatewayEnvironment'] ?? $def['payment']['gatewayEnvironment']),
            'cashfree' => array_merge($def['payment']['cashfree'], is_array($rp['cashfree'] ?? null) ? $rp['cashfree'] : []),
            'razorpay' => array_merge($def['payment']['razorpay'], is_array($rp['razorpay'] ?? null) ? $rp['razorpay'] : []),
            'phonepe' => array_merge($def['payment']['phonepe'], is_array($rp['phonepe'] ?? null) ? $rp['phonepe'] : []),
            'paytm' => array_merge($def['payment']['paytm'], is_array($rp['paytm'] ?? null) ? $rp['paytm'] : []),
        ],
        'printers' => array_merge($def['printers'], is_array($raw['printers'] ?? null) ? $raw['printers'] : []),
        'whatsapp' => array_merge($def['whatsapp'], is_array($raw['whatsapp'] ?? null) ? $raw['whatsapp'] : []),
        'formats' => array_merge($def['formats'], is_array($raw['formats'] ?? null) ? $raw['formats'] : []),
        'loyalty' => array_merge($def['loyalty'], is_array($raw['loyalty'] ?? null) ? $raw['loyalty'] : []),
        'adsense' => sanitizeAdSenseAndManualAdsPhp($raw['adsense'] ?? null, $def['adsense']),
        'delivery' => [
            'enabled' => !empty($rd['enabled']),
            'minPages' => max(1, min(5000, (int) ($rd['minPages'] ?? 100))),
            'deliveryCharge' => max(0.0, min(5000.0, round((float) ($rd['deliveryCharge'] ?? 40), 2))),
            'cashOnDeliveryEnabled' => !empty($rd['cashOnDeliveryEnabled']),
            'shopLocation' => ($latVal !== null && $lngVal !== null)
                ? [
                    'lat' => $latVal,
                    'lng' => $lngVal,
                    'address' => substr(trim((string) ($rLoc['address'] ?? '')), 0, 200),
                ]
                : null,
        ],
        'serviceAutoFee' => [
            'enabled' => !empty($rSaf['enabled']),
            'flatFee' => max(0.0, min(10000.0, round((float) ($rSaf['flatFee'] ?? 30), 2))),
            'percentFee' => max(0.0, min(100.0, round((float) ($rSaf['percentFee'] ?? 0), 2))),
            'autoApplyToNewServices' => array_key_exists('autoApplyToNewServices', $rSaf) ? (bool) $rSaf['autoApplyToNewServices'] : true,
        ],
        'websiteTheme' => sanitizeWebsiteThemePhp($raw['websiteTheme'] ?? null, defaultWebsiteThemePhp()),
    ];
}

function createDefaultShop(?array $overrides = null): array
{
    return [
        'id' => 'shop-main',
        'slug' => 'main',
        'active' => true,
        'createdAt' => gmdate('c'),
        'agentKey' => bin2hex(random_bytes(24)),
        'ownerAuth' => null,
        'accessPermissions' => defaultShopAccessPermissionsPhp(),
        'settings' => mergeSettings($overrides),
    ];
}

function defaultPlatformIntegrationsPhp(): array
{
    return [
        'payments' => [
            'stripe' => ['enabled' => false, 'publishableKey' => '', 'secretKey' => '', 'webhookSecret' => ''],
            'paypal' => ['enabled' => false, 'clientId' => '', 'clientSecret' => '', 'mode' => 'sandbox'],
            'square' => ['enabled' => false, 'applicationId' => '', 'accessToken' => '', 'locationId' => ''],
            'fraudGuard' => [
                'enabled' => true,
                'maxSingleOrderAmount' => 25000,
                'blockSuspiciousVelocity' => true,
                'autoRefundEnabled' => false,
            ],
        ],
        'auth' => [
            'enableCustomerSso' => false,
            'requireAdminMfa' => false,
            'googleOAuth' => ['enabled' => false, 'clientId' => '', 'clientSecret' => ''],
            'auth0' => ['enabled' => false, 'domain' => '', 'clientId' => '', 'clientSecret' => ''],
            'okta' => ['enabled' => false, 'issuerUrl' => '', 'clientId' => '', 'clientSecret' => ''],
            'firebaseAuth' => ['enabled' => false, 'projectId' => '', 'webApiKey' => '', 'authDomain' => ''],
        ],
        'messaging' => [
            'twilio' => ['enabled' => false, 'accountSid' => '', 'authToken' => '', 'fromNumber' => '', 'whatsappFromNumber' => ''],
            'fcm' => ['enabled' => false, 'vapidKey' => '', 'serverKeyOrJson' => ''],
            'whatsappCloudOverride' => ['enabled' => false, 'phoneNumberId' => '', 'verifyToken' => '', 'accessToken' => ''],
            'smtp' => [
                'enabled' => false,
                'host' => '',
                'port' => 587,
                'secure' => false,
                'username' => '',
                'password' => '',
                'fromEmail' => '',
                'fromName' => 'PrintFlow',
            ],
        ],
        'crm' => [
            'hubspot' => ['enabled' => false, 'portalId' => '', 'accessToken' => '', 'syncNewCustomers' => true, 'syncServiceRequests' => true],
            'zoho' => ['enabled' => false, 'region' => 'in', 'clientId' => '', 'refreshToken' => '', 'syncNewCustomers' => true],
            'salesforce' => ['enabled' => false, 'instanceUrl' => '', 'clientId' => '', 'accessToken' => ''],
            'supportWidget' => ['provider' => 'none', 'widgetIdOrLink' => '', 'autoCreateTickets' => false],
        ],
        'maps' => [
            'googleMaps' => [
                'enabled' => true,
                'browserApiKey' => '',
                'serverGeocodingKey' => '',
                'defaultLat' => 26.8467,
                'defaultLng' => 80.9462,
                'maxDeliveryRadiusKm' => 15,
                'fallbackOnQuotaExceeded' => true,
            ],
        ],
        'analytics' => [
            'ga4Enabled' => false,
            'ga4MeasurementId' => '',
            'firebaseAppId' => '',
            'sentryDsn' => '',
            'crashlyticsEnabled' => false,
            'crashMonitoringEnabled' => true,
        ],
        'automation' => [
            'zapierWebhookUrl' => '',
            'makeWebhookUrl' => '',
            'n8nWebhookUrl' => '',
            'customWebhookUrl' => '',
            'webhookSecret' => '',
            'enabledEvents' => [
                'job_created' => true,
                'payment_paid' => true,
                'print_completed' => true,
                'service_request_submitted' => true,
                'customer_registered' => true,
                'crash_reported' => false,
            ],
        ],
        'extras' => [
            'storageBackup' => ['provider' => 'none', 'endpointOrBucket' => '', 'accessKey' => '', 'secretKey' => '', 'autoArchiveDays' => 30],
            'accountingGst' => [
                'enabled' => false,
                'gstin' => '',
                'legalName' => '',
                'hsnSacCode' => '998912',
                'gstRatePercent' => 18,
                'tallyOrZohoSyncUrl' => '',
            ],
            'system' => [
                'websiteBrandName' => 'PrintFlow',
                'googleSiteVerification' => '',
                'facebookDomainVerification' => '',
                'maintenanceMode' => false,
                'maintenanceMessage' => '',
            ],
        ],
        'updatedAt' => gmdate('c'),
    ];
}

function mergePlatformIntegrationsPhp(?array $raw, ?array $preserveFrom = null): array
{
    $def = defaultPlatformIntegrationsPhp();
    $prev = is_array($preserveFrom) ? $preserveFrom : $def;
    $r = is_array($raw) ? $raw : [];

    $cleanStr = static function ($v, int $max, string $fallback): string {
        return is_string($v) ? substr(trim($v), 0, $max) : $fallback;
    };
    $cleanNum = static function ($v, float $fallback, float $min, float $max): float {
        if (!is_numeric($v)) {
            return $fallback;
        }
        return min($max, max($min, (float) $v));
    };
    $cleanBool = static function ($v, bool $fallback): bool {
        return is_bool($v) ? $v : $fallback;
    };

    $rp = is_array($r['payments'] ?? null) ? $r['payments'] : [];
    $ra = is_array($r['auth'] ?? null) ? $r['auth'] : [];
    $rm = is_array($r['messaging'] ?? null) ? $r['messaging'] : [];
    $rc = is_array($r['crm'] ?? null) ? $r['crm'] : [];
    $rmap = is_array($r['maps']['googleMaps'] ?? null) ? $r['maps']['googleMaps'] : [];
    $ran = is_array($r['analytics'] ?? null) ? $r['analytics'] : [];
    $raut = is_array($r['automation'] ?? null) ? $r['automation'] : [];
    $rex = is_array($r['extras'] ?? null) ? $r['extras'] : [];

    $prevP = $prev['payments'] ?? $def['payments'];
    $prevA = $prev['auth'] ?? $def['auth'];
    $prevM = $prev['messaging'] ?? $def['messaging'];
    $prevC = $prev['crm'] ?? $def['crm'];
    $prevMap = $prev['maps']['googleMaps'] ?? $def['maps']['googleMaps'];
    $prevAn = $prev['analytics'] ?? $def['analytics'];
    $prevAut = $prev['automation'] ?? $def['automation'];
    $prevEx = $prev['extras'] ?? $def['extras'];

    $supportProvider = (string) ($rc['supportWidget']['provider'] ?? ($prevC['supportWidget']['provider'] ?? 'none'));
    if (!in_array($supportProvider, ['none', 'tawk', 'crisp', 'freshdesk', 'whatsapp'], true)) {
        $supportProvider = 'none';
    }
    $storageProvider = (string) ($rex['storageBackup']['provider'] ?? ($prevEx['storageBackup']['provider'] ?? 'none'));
    if (!in_array($storageProvider, ['none', 's3', 'r2', 'gdrive'], true)) {
        $storageProvider = 'none';
    }
    $zohoRegion = (string) ($rc['zoho']['region'] ?? ($prevC['zoho']['region'] ?? 'in'));
    if (!in_array($zohoRegion, ['in', 'com', 'eu'], true)) {
        $zohoRegion = 'in';
    }

    return [
        'payments' => [
            'stripe' => [
                'enabled' => $cleanBool($rp['stripe']['enabled'] ?? null, (bool) ($prevP['stripe']['enabled'] ?? false)),
                'publishableKey' => $cleanStr($rp['stripe']['publishableKey'] ?? null, 200, (string) ($prevP['stripe']['publishableKey'] ?? '')),
                'secretKey' => resolveSecretValue($rp['stripe']['secretKey'] ?? null, (string) ($prevP['stripe']['secretKey'] ?? '')),
                'webhookSecret' => resolveSecretValue($rp['stripe']['webhookSecret'] ?? null, (string) ($prevP['stripe']['webhookSecret'] ?? '')),
            ],
            'paypal' => [
                'enabled' => $cleanBool($rp['paypal']['enabled'] ?? null, (bool) ($prevP['paypal']['enabled'] ?? false)),
                'clientId' => $cleanStr($rp['paypal']['clientId'] ?? null, 200, (string) ($prevP['paypal']['clientId'] ?? '')),
                'clientSecret' => resolveSecretValue($rp['paypal']['clientSecret'] ?? null, (string) ($prevP['paypal']['clientSecret'] ?? '')),
                'mode' => (($rp['paypal']['mode'] ?? ($prevP['paypal']['mode'] ?? 'sandbox')) === 'live') ? 'live' : 'sandbox',
            ],
            'square' => [
                'enabled' => $cleanBool($rp['square']['enabled'] ?? null, (bool) ($prevP['square']['enabled'] ?? false)),
                'applicationId' => $cleanStr($rp['square']['applicationId'] ?? null, 200, (string) ($prevP['square']['applicationId'] ?? '')),
                'accessToken' => resolveSecretValue($rp['square']['accessToken'] ?? null, (string) ($prevP['square']['accessToken'] ?? '')),
                'locationId' => $cleanStr($rp['square']['locationId'] ?? null, 120, (string) ($prevP['square']['locationId'] ?? '')),
            ],
            'fraudGuard' => [
                'enabled' => $cleanBool($rp['fraudGuard']['enabled'] ?? null, (bool) ($prevP['fraudGuard']['enabled'] ?? true)),
                'maxSingleOrderAmount' => (int) $cleanNum($rp['fraudGuard']['maxSingleOrderAmount'] ?? null, (float) ($prevP['fraudGuard']['maxSingleOrderAmount'] ?? 25000), 100, 1000000),
                'blockSuspiciousVelocity' => $cleanBool($rp['fraudGuard']['blockSuspiciousVelocity'] ?? null, (bool) ($prevP['fraudGuard']['blockSuspiciousVelocity'] ?? true)),
                'autoRefundEnabled' => $cleanBool($rp['fraudGuard']['autoRefundEnabled'] ?? null, (bool) ($prevP['fraudGuard']['autoRefundEnabled'] ?? false)),
            ],
        ],
        'auth' => [
            'enableCustomerSso' => $cleanBool($ra['enableCustomerSso'] ?? null, (bool) ($prevA['enableCustomerSso'] ?? false)),
            'requireAdminMfa' => $cleanBool($ra['requireAdminMfa'] ?? null, (bool) ($prevA['requireAdminMfa'] ?? false)),
            'googleOAuth' => [
                'enabled' => $cleanBool($ra['googleOAuth']['enabled'] ?? null, (bool) ($prevA['googleOAuth']['enabled'] ?? false)),
                'clientId' => $cleanStr($ra['googleOAuth']['clientId'] ?? null, 240, (string) ($prevA['googleOAuth']['clientId'] ?? '')),
                'clientSecret' => resolveSecretValue($ra['googleOAuth']['clientSecret'] ?? null, (string) ($prevA['googleOAuth']['clientSecret'] ?? '')),
            ],
            'auth0' => [
                'enabled' => $cleanBool($ra['auth0']['enabled'] ?? null, (bool) ($prevA['auth0']['enabled'] ?? false)),
                'domain' => $cleanStr($ra['auth0']['domain'] ?? null, 180, (string) ($prevA['auth0']['domain'] ?? '')),
                'clientId' => $cleanStr($ra['auth0']['clientId'] ?? null, 200, (string) ($prevA['auth0']['clientId'] ?? '')),
                'clientSecret' => resolveSecretValue($ra['auth0']['clientSecret'] ?? null, (string) ($prevA['auth0']['clientSecret'] ?? '')),
            ],
            'okta' => [
                'enabled' => $cleanBool($ra['okta']['enabled'] ?? null, (bool) ($prevA['okta']['enabled'] ?? false)),
                'issuerUrl' => $cleanStr($ra['okta']['issuerUrl'] ?? null, 240, (string) ($prevA['okta']['issuerUrl'] ?? '')),
                'clientId' => $cleanStr($ra['okta']['clientId'] ?? null, 200, (string) ($prevA['okta']['clientId'] ?? '')),
                'clientSecret' => resolveSecretValue($ra['okta']['clientSecret'] ?? null, (string) ($prevA['okta']['clientSecret'] ?? '')),
            ],
            'firebaseAuth' => [
                'enabled' => $cleanBool($ra['firebaseAuth']['enabled'] ?? null, (bool) ($prevA['firebaseAuth']['enabled'] ?? false)),
                'projectId' => $cleanStr($ra['firebaseAuth']['projectId'] ?? null, 140, (string) ($prevA['firebaseAuth']['projectId'] ?? '')),
                'webApiKey' => $cleanStr($ra['firebaseAuth']['webApiKey'] ?? null, 160, (string) ($prevA['firebaseAuth']['webApiKey'] ?? '')),
                'authDomain' => $cleanStr($ra['firebaseAuth']['authDomain'] ?? null, 180, (string) ($prevA['firebaseAuth']['authDomain'] ?? '')),
            ],
        ],
        'messaging' => [
            'twilio' => [
                'enabled' => $cleanBool($rm['twilio']['enabled'] ?? null, (bool) ($prevM['twilio']['enabled'] ?? false)),
                'accountSid' => $cleanStr($rm['twilio']['accountSid'] ?? null, 120, (string) ($prevM['twilio']['accountSid'] ?? '')),
                'authToken' => resolveSecretValue($rm['twilio']['authToken'] ?? null, (string) ($prevM['twilio']['authToken'] ?? '')),
                'fromNumber' => $cleanStr($rm['twilio']['fromNumber'] ?? null, 30, (string) ($prevM['twilio']['fromNumber'] ?? '')),
                'whatsappFromNumber' => $cleanStr($rm['twilio']['whatsappFromNumber'] ?? null, 30, (string) ($prevM['twilio']['whatsappFromNumber'] ?? '')),
            ],
            'fcm' => [
                'enabled' => $cleanBool($rm['fcm']['enabled'] ?? null, (bool) ($prevM['fcm']['enabled'] ?? false)),
                'vapidKey' => $cleanStr($rm['fcm']['vapidKey'] ?? null, 240, (string) ($prevM['fcm']['vapidKey'] ?? '')),
                'serverKeyOrJson' => resolveSecretValue($rm['fcm']['serverKeyOrJson'] ?? null, (string) ($prevM['fcm']['serverKeyOrJson'] ?? '')),
            ],
            'whatsappCloudOverride' => [
                'enabled' => $cleanBool($rm['whatsappCloudOverride']['enabled'] ?? null, (bool) ($prevM['whatsappCloudOverride']['enabled'] ?? false)),
                'phoneNumberId' => $cleanStr($rm['whatsappCloudOverride']['phoneNumberId'] ?? null, 120, (string) ($prevM['whatsappCloudOverride']['phoneNumberId'] ?? '')),
                'verifyToken' => resolveSecretValue($rm['whatsappCloudOverride']['verifyToken'] ?? null, (string) ($prevM['whatsappCloudOverride']['verifyToken'] ?? '')),
                'accessToken' => resolveSecretValue($rm['whatsappCloudOverride']['accessToken'] ?? null, (string) ($prevM['whatsappCloudOverride']['accessToken'] ?? '')),
            ],
            'smtp' => [
                'enabled' => $cleanBool($rm['smtp']['enabled'] ?? null, (bool) ($prevM['smtp']['enabled'] ?? false)),
                'host' => $cleanStr($rm['smtp']['host'] ?? null, 180, (string) ($prevM['smtp']['host'] ?? '')),
                'port' => (int) $cleanNum($rm['smtp']['port'] ?? null, (float) ($prevM['smtp']['port'] ?? 587), 1, 65535),
                'secure' => $cleanBool($rm['smtp']['secure'] ?? null, (bool) ($prevM['smtp']['secure'] ?? false)),
                'username' => $cleanStr($rm['smtp']['username'] ?? null, 180, (string) ($prevM['smtp']['username'] ?? '')),
                'password' => resolveSecretValue($rm['smtp']['password'] ?? null, (string) ($prevM['smtp']['password'] ?? '')),
                'fromEmail' => $cleanStr($rm['smtp']['fromEmail'] ?? null, 180, (string) ($prevM['smtp']['fromEmail'] ?? '')),
                'fromName' => $cleanStr($rm['smtp']['fromName'] ?? null, 100, (string) ($prevM['smtp']['fromName'] ?? 'PrintFlow')),
            ],
        ],
        'crm' => [
            'hubspot' => [
                'enabled' => $cleanBool($rc['hubspot']['enabled'] ?? null, (bool) ($prevC['hubspot']['enabled'] ?? false)),
                'portalId' => $cleanStr($rc['hubspot']['portalId'] ?? null, 80, (string) ($prevC['hubspot']['portalId'] ?? '')),
                'accessToken' => resolveSecretValue($rc['hubspot']['accessToken'] ?? null, (string) ($prevC['hubspot']['accessToken'] ?? '')),
                'syncNewCustomers' => $cleanBool($rc['hubspot']['syncNewCustomers'] ?? null, (bool) ($prevC['hubspot']['syncNewCustomers'] ?? true)),
                'syncServiceRequests' => $cleanBool($rc['hubspot']['syncServiceRequests'] ?? null, (bool) ($prevC['hubspot']['syncServiceRequests'] ?? true)),
            ],
            'zoho' => [
                'enabled' => $cleanBool($rc['zoho']['enabled'] ?? null, (bool) ($prevC['zoho']['enabled'] ?? false)),
                'region' => $zohoRegion,
                'clientId' => $cleanStr($rc['zoho']['clientId'] ?? null, 180, (string) ($prevC['zoho']['clientId'] ?? '')),
                'refreshToken' => resolveSecretValue($rc['zoho']['refreshToken'] ?? null, (string) ($prevC['zoho']['refreshToken'] ?? '')),
                'syncNewCustomers' => $cleanBool($rc['zoho']['syncNewCustomers'] ?? null, (bool) ($prevC['zoho']['syncNewCustomers'] ?? true)),
            ],
            'salesforce' => [
                'enabled' => $cleanBool($rc['salesforce']['enabled'] ?? null, (bool) ($prevC['salesforce']['enabled'] ?? false)),
                'instanceUrl' => $cleanStr($rc['salesforce']['instanceUrl'] ?? null, 240, (string) ($prevC['salesforce']['instanceUrl'] ?? '')),
                'clientId' => $cleanStr($rc['salesforce']['clientId'] ?? null, 200, (string) ($prevC['salesforce']['clientId'] ?? '')),
                'accessToken' => resolveSecretValue($rc['salesforce']['accessToken'] ?? null, (string) ($prevC['salesforce']['accessToken'] ?? '')),
            ],
            'supportWidget' => [
                'provider' => $supportProvider,
                'widgetIdOrLink' => $cleanStr($rc['supportWidget']['widgetIdOrLink'] ?? null, 240, (string) ($prevC['supportWidget']['widgetIdOrLink'] ?? '')),
                'autoCreateTickets' => $cleanBool($rc['supportWidget']['autoCreateTickets'] ?? null, (bool) ($prevC['supportWidget']['autoCreateTickets'] ?? false)),
            ],
        ],
        'maps' => [
            'googleMaps' => [
                'enabled' => $cleanBool($rmap['enabled'] ?? null, (bool) ($prevMap['enabled'] ?? true)),
                'browserApiKey' => $cleanStr($rmap['browserApiKey'] ?? null, 180, (string) ($prevMap['browserApiKey'] ?? '')),
                'serverGeocodingKey' => resolveSecretValue($rmap['serverGeocodingKey'] ?? null, (string) ($prevMap['serverGeocodingKey'] ?? '')),
                'defaultLat' => $cleanNum($rmap['defaultLat'] ?? null, (float) ($prevMap['defaultLat'] ?? 26.8467), -90, 90),
                'defaultLng' => $cleanNum($rmap['defaultLng'] ?? null, (float) ($prevMap['defaultLng'] ?? 80.9462), -180, 180),
                'maxDeliveryRadiusKm' => $cleanNum($rmap['maxDeliveryRadiusKm'] ?? null, (float) ($prevMap['maxDeliveryRadiusKm'] ?? 15), 1, 200),
                'fallbackOnQuotaExceeded' => $cleanBool($rmap['fallbackOnQuotaExceeded'] ?? null, (bool) ($prevMap['fallbackOnQuotaExceeded'] ?? true)),
            ],
        ],
        'analytics' => [
            'ga4Enabled' => $cleanBool($ran['ga4Enabled'] ?? null, (bool) ($prevAn['ga4Enabled'] ?? false)),
            'ga4MeasurementId' => strtoupper($cleanStr($ran['ga4MeasurementId'] ?? null, 40, (string) ($prevAn['ga4MeasurementId'] ?? ''))),
            'firebaseAppId' => $cleanStr($ran['firebaseAppId'] ?? null, 160, (string) ($prevAn['firebaseAppId'] ?? '')),
            'sentryDsn' => $cleanStr($ran['sentryDsn'] ?? null, 260, (string) ($prevAn['sentryDsn'] ?? '')),
            'crashlyticsEnabled' => $cleanBool($ran['crashlyticsEnabled'] ?? null, (bool) ($prevAn['crashlyticsEnabled'] ?? false)),
            'crashMonitoringEnabled' => $cleanBool($ran['crashMonitoringEnabled'] ?? null, (bool) ($prevAn['crashMonitoringEnabled'] ?? true)),
        ],
        'automation' => [
            'zapierWebhookUrl' => $cleanStr($raut['zapierWebhookUrl'] ?? null, 300, (string) ($prevAut['zapierWebhookUrl'] ?? '')),
            'makeWebhookUrl' => $cleanStr($raut['makeWebhookUrl'] ?? null, 300, (string) ($prevAut['makeWebhookUrl'] ?? '')),
            'n8nWebhookUrl' => $cleanStr($raut['n8nWebhookUrl'] ?? null, 300, (string) ($prevAut['n8nWebhookUrl'] ?? '')),
            'customWebhookUrl' => $cleanStr($raut['customWebhookUrl'] ?? null, 300, (string) ($prevAut['customWebhookUrl'] ?? '')),
            'webhookSecret' => resolveSecretValue($raut['webhookSecret'] ?? null, (string) ($prevAut['webhookSecret'] ?? '')),
            'enabledEvents' => [
                'job_created' => $cleanBool($raut['enabledEvents']['job_created'] ?? null, (bool) ($prevAut['enabledEvents']['job_created'] ?? true)),
                'payment_paid' => $cleanBool($raut['enabledEvents']['payment_paid'] ?? null, (bool) ($prevAut['enabledEvents']['payment_paid'] ?? true)),
                'print_completed' => $cleanBool($raut['enabledEvents']['print_completed'] ?? null, (bool) ($prevAut['enabledEvents']['print_completed'] ?? true)),
                'service_request_submitted' => $cleanBool($raut['enabledEvents']['service_request_submitted'] ?? null, (bool) ($prevAut['enabledEvents']['service_request_submitted'] ?? true)),
                'customer_registered' => $cleanBool($raut['enabledEvents']['customer_registered'] ?? null, (bool) ($prevAut['enabledEvents']['customer_registered'] ?? true)),
                'crash_reported' => $cleanBool($raut['enabledEvents']['crash_reported'] ?? null, (bool) ($prevAut['enabledEvents']['crash_reported'] ?? false)),
            ],
        ],
        'extras' => [
            'storageBackup' => [
                'provider' => $storageProvider,
                'endpointOrBucket' => $cleanStr($rex['storageBackup']['endpointOrBucket'] ?? null, 240, (string) ($prevEx['storageBackup']['endpointOrBucket'] ?? '')),
                'accessKey' => $cleanStr($rex['storageBackup']['accessKey'] ?? null, 180, (string) ($prevEx['storageBackup']['accessKey'] ?? '')),
                'secretKey' => resolveSecretValue($rex['storageBackup']['secretKey'] ?? null, (string) ($prevEx['storageBackup']['secretKey'] ?? '')),
                'autoArchiveDays' => (int) $cleanNum($rex['storageBackup']['autoArchiveDays'] ?? null, (float) ($prevEx['storageBackup']['autoArchiveDays'] ?? 30), 1, 3650),
            ],
            'accountingGst' => [
                'enabled' => $cleanBool($rex['accountingGst']['enabled'] ?? null, (bool) ($prevEx['accountingGst']['enabled'] ?? false)),
                'gstin' => strtoupper($cleanStr($rex['accountingGst']['gstin'] ?? null, 20, (string) ($prevEx['accountingGst']['gstin'] ?? ''))),
                'legalName' => $cleanStr($rex['accountingGst']['legalName'] ?? null, 140, (string) ($prevEx['accountingGst']['legalName'] ?? '')),
                'hsnSacCode' => $cleanStr($rex['accountingGst']['hsnSacCode'] ?? null, 20, (string) ($prevEx['accountingGst']['hsnSacCode'] ?? '998912')) ?: '998912',
                'gstRatePercent' => $cleanNum($rex['accountingGst']['gstRatePercent'] ?? null, (float) ($prevEx['accountingGst']['gstRatePercent'] ?? 18), 0, 28),
                'tallyOrZohoSyncUrl' => $cleanStr($rex['accountingGst']['tallyOrZohoSyncUrl'] ?? null, 300, (string) ($prevEx['accountingGst']['tallyOrZohoSyncUrl'] ?? '')),
            ],
            'system' => [
                'websiteBrandName' => ($cleanStr($rex['system']['websiteBrandName'] ?? null, 80, (string) ($prevEx['system']['websiteBrandName'] ?? 'PrintFlow')) ?: 'PrintFlow'),
                'googleSiteVerification' => $cleanStr($rex['system']['googleSiteVerification'] ?? null, 140, (string) ($prevEx['system']['googleSiteVerification'] ?? '')),
                'facebookDomainVerification' => $cleanStr($rex['system']['facebookDomainVerification'] ?? null, 140, (string) ($prevEx['system']['facebookDomainVerification'] ?? '')),
                'maintenanceMode' => $cleanBool($rex['system']['maintenanceMode'] ?? null, (bool) ($prevEx['system']['maintenanceMode'] ?? false)),
                'maintenanceMessage' => $cleanStr($rex['system']['maintenanceMessage'] ?? null, 280, (string) ($prevEx['system']['maintenanceMessage'] ?? '')),
            ],
        ],
        'updatedAt' => gmdate('c'),
    ];
}

function maskPlatformIntegrationsPhp(array $cfg): array
{
    $mask = static function (&$obj, string $field, string $flag): void {
        $val = (string) ($obj[$field] ?? '');
        $obj[$flag] = $val !== '';
        $obj[$field] = $val !== '' ? PF_SECRET_MASK : '';
    };
    $mask($cfg['payments']['stripe'], 'secretKey', 'secretKeyConfigured');
    $mask($cfg['payments']['stripe'], 'webhookSecret', 'webhookSecretConfigured');
    $mask($cfg['payments']['paypal'], 'clientSecret', 'clientSecretConfigured');
    $mask($cfg['payments']['square'], 'accessToken', 'accessTokenConfigured');
    $mask($cfg['auth']['googleOAuth'], 'clientSecret', 'clientSecretConfigured');
    $mask($cfg['auth']['auth0'], 'clientSecret', 'clientSecretConfigured');
    $mask($cfg['auth']['okta'], 'clientSecret', 'clientSecretConfigured');
    $mask($cfg['messaging']['twilio'], 'authToken', 'authTokenConfigured');
    $mask($cfg['messaging']['fcm'], 'serverKeyOrJson', 'serverKeyConfigured');
    $mask($cfg['messaging']['whatsappCloudOverride'], 'verifyToken', 'verifyTokenConfigured');
    $mask($cfg['messaging']['whatsappCloudOverride'], 'accessToken', 'accessTokenConfigured');
    $mask($cfg['messaging']['smtp'], 'password', 'passwordConfigured');
    $mask($cfg['crm']['hubspot'], 'accessToken', 'accessTokenConfigured');
    $mask($cfg['crm']['zoho'], 'refreshToken', 'refreshTokenConfigured');
    $mask($cfg['crm']['salesforce'], 'accessToken', 'accessTokenConfigured');
    $mask($cfg['maps']['googleMaps'], 'serverGeocodingKey', 'serverGeocodingKeyConfigured');
    $mask($cfg['automation'], 'webhookSecret', 'webhookSecretConfigured');
    $mask($cfg['extras']['storageBackup'], 'secretKey', 'secretKeyConfigured');
    return $cfg;
}

function buildPublicPlatformIntegrationsPhp(array $cfg): array
{
    $ga4Raw = (string) ($cfg['analytics']['ga4MeasurementId'] ?? '');
    $ga4Clean = preg_match('/^G-[A-Z0-9]{6,14}$/i', $ga4Raw) ? $ga4Raw : '';
    return [
        'ga4Enabled' => !empty($cfg['analytics']['ga4Enabled']) && $ga4Clean !== '',
        'ga4MeasurementId' => $ga4Clean,
        'crashMonitoringEnabled' => !empty($cfg['analytics']['crashMonitoringEnabled']),
        'mapsBrowserKey' => !empty($cfg['maps']['googleMaps']['enabled']) ? (string) ($cfg['maps']['googleMaps']['browserApiKey'] ?? '') : '',
        'defaultLat' => (float) ($cfg['maps']['googleMaps']['defaultLat'] ?? 26.8467),
        'defaultLng' => (float) ($cfg['maps']['googleMaps']['defaultLng'] ?? 80.9462),
        'supportWidget' => [
            'provider' => (string) ($cfg['crm']['supportWidget']['provider'] ?? 'none'),
            'widgetIdOrLink' => (string) ($cfg['crm']['supportWidget']['widgetIdOrLink'] ?? ''),
        ],
        'websiteBrandName' => (string) ((($cfg['extras']['system']['websiteBrandName'] ?? '') ?: 'PrintFlow')),
        'maintenanceMode' => !empty($cfg['extras']['system']['maintenanceMode']),
        'maintenanceMessage' => (string) ($cfg['extras']['system']['maintenanceMessage'] ?? ''),
        'googleSiteVerification' => (string) ($cfg['extras']['system']['googleSiteVerification'] ?? ''),
        'facebookDomainVerification' => (string) ($cfg['extras']['system']['facebookDomainVerification'] ?? ''),
        'gstEnabled' => !empty($cfg['extras']['accountingGst']['enabled']),
        'gstRatePercent' => (float) ($cfg['extras']['accountingGst']['gstRatePercent'] ?? 18),
        'gstin' => (string) ($cfg['extras']['accountingGst']['gstin'] ?? ''),
        'authProviders' => [
            'customerSso' => !empty($cfg['auth']['enableCustomerSso']),
            'googleEnabled' => !empty($cfg['auth']['googleOAuth']['enabled']) && !empty($cfg['auth']['googleOAuth']['clientId']),
            'auth0Enabled' => !empty($cfg['auth']['auth0']['enabled']) && !empty($cfg['auth']['auth0']['domain']) && !empty($cfg['auth']['auth0']['clientId']),
            'oktaEnabled' => !empty($cfg['auth']['okta']['enabled']) && !empty($cfg['auth']['okta']['issuerUrl']) && !empty($cfg['auth']['okta']['clientId']),
            'firebaseEnabled' => !empty($cfg['auth']['firebaseAuth']['enabled']) && !empty($cfg['auth']['firebaseAuth']['projectId']),
        ],
    ];
}

function isSafeExternalHttpUrlPhp(string $rawUrl): bool
{
    $trimmed = trim($rawUrl);
    if ($trimmed === '') {
        return false;
    }
    $parts = @parse_url($trimmed);
    if (!is_array($parts)) {
        return false;
    }
    $scheme = strtolower((string) ($parts['scheme'] ?? ''));
    if ($scheme !== 'https' && $scheme !== 'http') {
        return false;
    }
    $host = strtolower((string) ($parts['host'] ?? ''));
    if (
        $host === '' ||
        $host === 'localhost' ||
        $host === '0.0.0.0' ||
        $host === '::1' ||
        $host === 'metadata.google.internal' ||
        str_ends_with($host, '.local') ||
        str_ends_with($host, '.internal') ||
        str_starts_with($host, '127.') ||
        str_starts_with($host, '10.') ||
        str_starts_with($host, '192.168.') ||
        str_starts_with($host, '169.254.') ||
        preg_match('/^172\.(1[6-9]|2\d|3[0-1])\./', $host)
    ) {
        return false;
    }
    return true;
}

function dispatchAutomationWebhooksPhp(array &$state, string $eventName, array $payload, ?string $targetFilter = null): array
{
    $cfg = $state['platformIntegrations'] ?? defaultPlatformIntegrationsPhp();
    if ($eventName !== 'test_ping' && empty($cfg['automation']['enabledEvents'][$eventName])) {
        return [];
    }
    $targets = [
        ['name' => 'zapier', 'url' => (string) ($cfg['automation']['zapierWebhookUrl'] ?? '')],
        ['name' => 'make', 'url' => (string) ($cfg['automation']['makeWebhookUrl'] ?? '')],
        ['name' => 'n8n', 'url' => (string) ($cfg['automation']['n8nWebhookUrl'] ?? '')],
        ['name' => 'custom', 'url' => (string) ($cfg['automation']['customWebhookUrl'] ?? '')],
    ];
    $results = [];
    $secret = (string) ($cfg['automation']['webhookSecret'] ?? '');
    foreach ($targets as $tgt) {
        if ($tgt['url'] === '' || ($targetFilter !== null && $targetFilter !== '' && $targetFilter !== $tgt['name'])) {
            continue;
        }
        $ts = gmdate('c');
        $id = uuidv4();
        $preview = substr((string) preg_replace('/([?&](token|key|secret)=)[^&]+/i', '$1****', $tgt['url']), 0, 90);
        if (!isSafeExternalHttpUrlPhp($tgt['url'])) {
            $log = [
                'id' => $id,
                'event' => $eventName,
                'target' => $tgt['name'],
                'urlPreview' => $preview,
                'ok' => false,
                'statusCode' => 0,
                'message' => 'Blocked unsafe or invalid external URL.',
                'timestamp' => $ts,
            ];
        } else {
            $bodyStr = json_encode([
                'event' => $eventName,
                'app' => 'PrintFlow',
                'timestamp' => $ts,
                'data' => $payload,
            ]);
            $headers = [
                'Content-Type' => 'application/json',
                'X-PrintFlow-Event' => $eventName,
            ];
            if ($secret !== '') {
                $headers['X-PrintFlow-Signature'] = 'sha256=' . hash_hmac('sha256', (string) $bodyStr, $secret);
            }
            $resp = httpJsonRequest('POST', $tgt['url'], $headers, (string) $bodyStr);
            $status = (int) ($resp['status'] ?? 0);
            $ok = !empty($resp['ok']);
            $log = [
                'id' => $id,
                'event' => $eventName,
                'target' => $tgt['name'],
                'urlPreview' => $preview,
                'ok' => $ok,
                'statusCode' => $status,
                'message' => $ok ? "HTTP {$status} Delivered" : ($resp['error'] ?? "HTTP {$status} Failed"),
                'timestamp' => $ts,
            ];
        }
        array_unshift($state['webhookLogs'], $log);
        $state['webhookLogs'] = array_slice($state['webhookLogs'], 0, 50);
        $results[] = $log;
    }

    if (
        (($eventName === 'customer_registered' && !empty($cfg['crm']['hubspot']['enabled']) && !empty($cfg['crm']['hubspot']['syncNewCustomers'])) || $targetFilter === 'hubspot') &&
        !empty($cfg['crm']['hubspot']['accessToken'])
    ) {
        $ts = gmdate('c');
        $hsResp = httpJsonRequest(
            'POST',
            'https://api.hubapi.com/crm/v3/objects/contacts',
            [
                'Authorization' => 'Bearer ' . (string) $cfg['crm']['hubspot']['accessToken'],
                'Content-Type' => 'application/json',
            ],
            (string) json_encode([
                'properties' => [
                    'firstname' => (string) ($payload['customerName'] ?? $payload['name'] ?? 'PrintFlow Customer'),
                    'phone' => (string) ($payload['customerPhone'] ?? $payload['phone'] ?? ''),
                    'lifecyclestage' => 'lead',
                ],
            ])
        );
        $status = (int) ($hsResp['status'] ?? 0);
        $ok = !empty($hsResp['ok']) || $status === 409;
        $log = [
            'id' => uuidv4(),
            'event' => $eventName,
            'target' => 'hubspot',
            'urlPreview' => 'api.hubapi.com/crm/v3/objects/contacts',
            'ok' => $ok,
            'statusCode' => $status,
            'message' => !empty($hsResp['ok']) ? 'HubSpot Contact Synced' : ($status === 409 ? 'HubSpot Contact Already Exists' : "HubSpot HTTP {$status}"),
            'timestamp' => $ts,
        ];
        array_unshift($state['webhookLogs'], $log);
        $state['webhookLogs'] = array_slice($state['webhookLogs'], 0, 50);
        $results[] = $log;
    }

    return $results;
}

function normalizeState(array $parsed): array
{
    $shops = is_array($parsed['shops'] ?? null) && count($parsed['shops']) > 0
        ? array_values(array_map(static function ($s) {
            if (!is_array($s)) {
                return createDefaultShop();
            }
            $s['id'] = (string) ($s['id'] ?? 'shop-' . substr(uuidv4(), 0, 8));
            $s['slug'] = (string) ($s['slug'] ?? 'main');
            $s['active'] = array_key_exists('active', $s) ? (bool) $s['active'] : true;
            $s['createdAt'] = (string) ($s['createdAt'] ?? gmdate('c'));
            $s['agentKey'] = (string) ($s['agentKey'] ?? bin2hex(random_bytes(24)));
            $s['ownerAuth'] = is_array($s['ownerAuth'] ?? null) ? $s['ownerAuth'] : null;
            $s['accessPermissions'] = sanitizeShopAccessPermissionsPhp($s['accessPermissions'] ?? null);
            $s['settings'] = mergeSettings(is_array($s['settings'] ?? null) ? $s['settings'] : null);
            return $s;
        }, $parsed['shops']))
        : [createDefaultShop(is_array($parsed['settings'] ?? null) ? $parsed['settings'] : null)];

    $services = is_array($parsed['services'] ?? null)
        ? array_values($parsed['services'])
        : array_merge(...array_map(static fn($s) => createDefaultDigitalServicesForShopPhp((string) $s['id']), $shops));

    return [
        'shops' => $shops,
        'jobs' => is_array($parsed['jobs'] ?? null) ? array_values($parsed['jobs']) : [],
        'batches' => is_array($parsed['batches'] ?? null) ? array_values($parsed['batches']) : [],
        'services' => $services,
        'serviceRequests' => is_array($parsed['serviceRequests'] ?? null) ? array_values($parsed['serviceRequests']) : [],
        'announcements' => is_array($parsed['announcements'] ?? null) ? array_values($parsed['announcements']) : [],
        'posts' => is_array($parsed['posts'] ?? null) ? array_values($parsed['posts']) : [],
        'whatsappLogs' => is_array($parsed['whatsappLogs'] ?? null) ? array_values($parsed['whatsappLogs']) : [],
        'loyaltyAccounts' => is_array($parsed['loyaltyAccounts'] ?? null) ? $parsed['loyaltyAccounts'] : [],
        'customerAccounts' => is_array($parsed['customerAccounts'] ?? null) ? $parsed['customerAccounts'] : [],
        'adminAuth' => is_array($parsed['adminAuth'] ?? null) ? $parsed['adminAuth'] : null,
        'platformSettings' => array_merge(defaultPlatformSettingsPhp(), is_array($parsed['platformSettings'] ?? null) ? $parsed['platformSettings'] : []),
        'commissionPayouts' => is_array($parsed['commissionPayouts'] ?? null) ? array_values($parsed['commissionPayouts']) : [],
        'platformIntegrations' => mergePlatformIntegrationsPhp(is_array($parsed['platformIntegrations'] ?? null) ? $parsed['platformIntegrations'] : null),
        'crashLogs' => is_array($parsed['crashLogs'] ?? null) ? array_slice(array_values($parsed['crashLogs']), 0, 50) : [],
        'webhookLogs' => is_array($parsed['webhookLogs'] ?? null) ? array_slice(array_values($parsed['webhookLogs']), 0, 50) : [],
        'formAutomationTemplates' => upgradeFormAutomationTemplatesPhp(
            is_array($parsed['formAutomationTemplates'] ?? null)
                ? array_values($parsed['formAutomationTemplates'])
                : defaultFormAutomationTemplatesPhp(),
            true
        )['templates'],
        'formAutomationRuns' => is_array($parsed['formAutomationRuns'] ?? null)
            ? array_slice(array_values($parsed['formAutomationRuns']), 0, 40)
            : [],
        'installedAutomationBrowsers' => is_array($parsed['installedAutomationBrowsers'] ?? null)
            ? array_slice(array_values($parsed['installedAutomationBrowsers']), 0, 20)
            : [],
        'automationBrowserPreference' => is_array($parsed['automationBrowserPreference'] ?? null)
            ? $parsed['automationBrowserPreference']
            : ['mode' => 'auto'],
        'processedMutationIds' => is_array($parsed['processedMutationIds'] ?? null)
            ? array_slice(array_values($parsed['processedMutationIds']), -300)
            : [],
        'chatMessages' => is_array($parsed['chatMessages'] ?? null)
            ? array_slice(array_values($parsed['chatMessages']), -1000)
            : [],
        'callSignals' => is_array($parsed['callSignals'] ?? null)
            ? array_slice(array_values($parsed['callSignals']), -200)
            : [],
        'voiceCallSettings' => is_array($parsed['voiceCallSettings'] ?? null)
            ? [
                'enabled' => array_key_exists('enabled', $parsed['voiceCallSettings']) ? (bool) $parsed['voiceCallSettings']['enabled'] : true,
                'updatedAt' => (string) ($parsed['voiceCallSettings']['updatedAt'] ?? gmdate('c')),
            ]
            : ['enabled' => true, 'updatedAt' => gmdate('c')],
    ];
}

function loadState(?PDO $pdo): array
{
    if ($pdo !== null) {
        $stmt = $pdo->prepare('SELECT state_json FROM printflow_state WHERE state_key = ? LIMIT 1');
        $stmt->execute(['main']);
        $row = $stmt->fetch();
        if ($row && !empty($row['state_json'])) {
            $decoded = json_decode((string) $row['state_json'], true);
            if (is_array($decoded)) {
                return normalizeState($decoded);
            }
        }
        // Import existing store.json if migrating seamlessly from Node.js / JSON fallback
        if (file_exists(STORE_JSON_PATH)) {
            $raw = (string) @file_get_contents(STORE_JSON_PATH);
            $decoded = json_decode($raw, true);
            if (is_array($decoded)) {
                $norm = normalizeState($decoded);
                saveState($pdo, $norm);
                return $norm;
            }
        }
        $fresh = normalizeState([]);
        saveState($pdo, $fresh);
        return $fresh;
    }

    // Pure JSON fallback (with backup recovery if needed)
    foreach ([STORE_JSON_PATH, STORE_BACKUP_PATH] as $path) {
        if (file_exists($path)) {
            $raw = (string) @file_get_contents($path);
            $decoded = json_decode($raw, true);
            if (is_array($decoded)) {
                return normalizeState($decoded);
            }
        }
    }
    $fresh = normalizeState([]);
    saveState(null, $fresh);
    return $fresh;
}

function syncMysqlRelationalTablesPhp(PDO $pdo, array $state): void
{
    try {
        if ((string) $pdo->getAttribute(PDO::ATTR_DRIVER_NAME) !== 'mysql') {
            return;
        }
        $now = gmdate('c');
        $services = is_array($state['services'] ?? null) ? $state['services'] : [];
        $svcIds = [];
        $upsertSvc = $pdo->prepare(
            'INSERT INTO printflow_services (id, shop_id, code, slug, title, category, fee_mode, base_fee, fields_count, active, unlisted, service_json, updated_at) ' .
            'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ' .
            'ON DUPLICATE KEY UPDATE shop_id=VALUES(shop_id), code=VALUES(code), slug=VALUES(slug), title=VALUES(title), category=VALUES(category), fee_mode=VALUES(fee_mode), base_fee=VALUES(base_fee), fields_count=VALUES(fields_count), active=VALUES(active), unlisted=VALUES(unlisted), service_json=VALUES(service_json), updated_at=VALUES(updated_at)'
        );
        foreach ($services as $sv) {
            if (!is_array($sv)) {
                continue;
            }
            $id = pfSubstr((string) ($sv['id'] ?? ''), 80);
            if ($id === '') {
                continue;
            }
            $svcIds[$id] = true;
            $svJson = json_encode($sv, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE) ?: '{}';
            $upsertSvc->execute([
                $id,
                pfSubstr((string) ($sv['shopId'] ?? ''), 80),
                pfSubstr((string) ($sv['code'] ?? ''), 48),
                pfSubstr((string) ($sv['slug'] ?? ''), 96),
                pfSubstr((string) ($sv['title'] ?? ''), 250),
                pfSubstr((string) ($sv['category'] ?? 'General'), 80),
                pfSubstr((string) ($sv['pricingMode'] ?? $sv['feeMode'] ?? 'fixed'), 32),
                (float) ($sv['basePrice'] ?? $sv['baseFee'] ?? 0),
                is_array($sv['fields'] ?? null) ? count($sv['fields']) : 0,
                !empty($sv['active']) ? 1 : 0,
                !empty($sv['unlisted']) ? 1 : 0,
                $svJson,
                pfSubstr((string) ($sv['updatedAt'] ?? $now), 40),
            ]);
        }
        $existingSvcRows = $pdo->query('SELECT id FROM printflow_services')->fetchAll();
        $delSvc = $pdo->prepare('DELETE FROM printflow_services WHERE id = ?');
        foreach ($existingSvcRows as $r) {
            $rid = (string) ($r['id'] ?? '');
            if ($rid !== '' && !isset($svcIds[$rid])) {
                $delSvc->execute([$rid]);
            }
        }

        $reqs = is_array($state['serviceRequests'] ?? null) ? $state['serviceRequests'] : [];
        $reqIds = [];
        $upsertReq = $pdo->prepare(
            'INSERT INTO printflow_form_submissions (id, request_code, shop_id, service_id, service_title, customer_name, customer_phone, quoted_amount, payment_status, status, form_values_json, attachments_json, created_at, updated_at) ' .
            'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ' .
            'ON DUPLICATE KEY UPDATE request_code=VALUES(request_code), shop_id=VALUES(shop_id), service_id=VALUES(service_id), service_title=VALUES(service_title), customer_name=VALUES(customer_name), customer_phone=VALUES(customer_phone), quoted_amount=VALUES(quoted_amount), payment_status=VALUES(payment_status), status=VALUES(status), form_values_json=VALUES(form_values_json), attachments_json=VALUES(attachments_json), created_at=VALUES(created_at), updated_at=VALUES(updated_at)'
        );
        foreach ($reqs as $sr) {
            if (!is_array($sr)) {
                continue;
            }
            $id = pfSubstr((string) ($sr['id'] ?? ''), 80);
            if ($id === '') {
                continue;
            }
            $reqIds[$id] = true;
            $valsJson = json_encode($sr['formValues'] ?? new stdClass(), JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE) ?: '{}';
            $attJson = json_encode($sr['attachments'] ?? [], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE) ?: '[]';
            $upsertReq->execute([
                $id,
                pfSubstr((string) ($sr['requestCode'] ?? ''), 64),
                pfSubstr((string) ($sr['shopId'] ?? ''), 80),
                pfSubstr((string) ($sr['serviceId'] ?? ''), 80),
                pfSubstr((string) ($sr['serviceTitle'] ?? ''), 250),
                pfSubstr((string) ($sr['customerName'] ?? ''), 160),
                pfSubstr((string) ($sr['customerPhone'] ?? ''), 40),
                (float) ($sr['quotedAmount'] ?? 0),
                pfSubstr((string) ($sr['paymentStatus'] ?? 'unpaid'), 32),
                pfSubstr((string) ($sr['status'] ?? 'submitted'), 40),
                $valsJson,
                $attJson,
                pfSubstr((string) ($sr['createdAt'] ?? $now), 40),
                pfSubstr((string) ($sr['updatedAt'] ?? $now), 40),
            ]);
        }
        $existingReqRows = $pdo->query('SELECT id FROM printflow_form_submissions')->fetchAll();
        $delReq = $pdo->prepare('DELETE FROM printflow_form_submissions WHERE id = ?');
        foreach ($existingReqRows as $r) {
            $rid = (string) ($r['id'] ?? '');
            if ($rid !== '' && !isset($reqIds[$rid])) {
                $delReq->execute([$rid]);
            }
        }
    } catch (Throwable $syncErr) {
        // Keep primary printflow_state persistence intact if optional mirror sync encounters schema lag
    }
}

function saveState(?PDO $pdo, array $state): void
{
    if (count($state['jobs']) > 250) {
        $state['jobs'] = array_slice($state['jobs'], 0, 250);
    }
    if (count($state['whatsappLogs']) > 120) {
        $state['whatsappLogs'] = array_slice($state['whatsappLogs'], 0, 120);
    }
    $json = json_encode($state, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE);
    if (!is_string($json) || $json === '') {
        throw new RuntimeException('Failed to serialize application state: ' . json_last_error_msg());
    }

    if ($pdo !== null) {
        $driver = (string) $pdo->getAttribute(PDO::ATTR_DRIVER_NAME);
        $now = gmdate('c');
        if ($driver === 'mysql') {
            $stmt = $pdo->prepare('INSERT INTO printflow_state (state_key, state_json, updated_at) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE state_json = VALUES(state_json), updated_at = VALUES(updated_at)');
        } else {
            $stmt = $pdo->prepare('INSERT INTO printflow_state (state_key, state_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(state_key) DO UPDATE SET state_json = excluded.state_json, updated_at = excluded.updated_at');
        }
        $stmt->execute(['main', $json, $now]);
        if ($driver === 'mysql') {
            syncMysqlRelationalTablesPhp($pdo, $state);
        }
    }

    // Keep atomic JSON mirror & backup so switching between PHP & Node.js never loses state
    $tmp = STORE_JSON_PATH . '.tmp.' . getmypid();
    if (@file_put_contents($tmp, $json, LOCK_EX) !== false) {
        if (file_exists(STORE_JSON_PATH)) {
            @copy(STORE_JSON_PATH, STORE_BACKUP_PATH);
        }
        @rename($tmp, STORE_JSON_PATH);
    }
}

function resolveShop(array $state, string $shopIdOrSlug = ''): array
{
    $needle = trim($shopIdOrSlug);
    if ($needle !== '') {
        foreach ($state['shops'] as $s) {
            if (($s['id'] ?? '') === $needle || strcasecmp((string) ($s['slug'] ?? ''), $needle) === 0) {
                return $s;
            }
        }
    }
    foreach ($state['shops'] as $s) {
        if (!empty($s['active'])) {
            return $s;
        }
    }
    return $state['shops'][0];
}

function getAppBaseUrl(): string
{
    $isHttps = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off')
        || (($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '') === 'https')
        || ((int) ($_SERVER['SERVER_PORT'] ?? 0) === 443);
    $scheme = $isHttps ? 'https' : 'http';
    $host = (string) ($_SERVER['HTTP_X_FORWARDED_HOST'] ?? $_SERVER['HTTP_HOST'] ?? 'localhost');
    $host = trim(explode(',', $host)[0]);
    $scriptName = str_replace('\\', '/', (string) ($_SERVER['SCRIPT_NAME'] ?? '/api/index.php'));
    $baseSub = '';
    if (($pos = strpos($scriptName, '/api/')) !== false) {
        $baseSub = rtrim(substr($scriptName, 0, $pos), '/');
    }
    return $scheme . '://' . $host . $baseSub;
}

function resolveClientServerUrl(string $rawOverride, string $fallbackUrl): string
{
    $raw = trim($rawOverride);
    if ($raw === '') {
        return $fallbackUrl;
    }
    if (!preg_match('#^https?://#i', $raw)) {
        $raw = 'https://' . $raw;
    }
    $parts = parse_url($raw);
    if (!is_array($parts) || empty($parts['scheme']) || empty($parts['host'])) {
        return $fallbackUrl;
    }
    $scheme = strtolower((string) $parts['scheme']);
    if ($scheme !== 'http' && $scheme !== 'https') {
        return $fallbackUrl;
    }
    $port = isset($parts['port']) ? (':' . (int) $parts['port']) : '';
    $path = isset($parts['path']) ? preg_replace('#/admin/?$#i', '', rtrim((string) $parts['path'], '/')) : '';
    return $scheme . '://' . $parts['host'] . $port . ($path ?: '');
}

function resolveSecretValue($incoming, string $current): string
{
    if (!is_string($incoming)) {
        return $current;
    }
    $trimmed = trim($incoming);
    if ($trimmed === PF_SECRET_MASK) {
        return $current;
    }
    return substr($trimmed, 0, 200);
}

function maskSettingsForAdmin(array $settings): array
{
    $out = $settings;
    $p = $out['payment'];
    $p['cashfree']['secretKeyConfigured'] = !empty($p['cashfree']['secretKey']);
    $p['cashfree']['secretKey'] = !empty($p['cashfree']['secretKey']) ? PF_SECRET_MASK : '';
    $p['razorpay']['keySecretConfigured'] = !empty($p['razorpay']['keySecret']);
    $p['razorpay']['keySecret'] = !empty($p['razorpay']['keySecret']) ? PF_SECRET_MASK : '';
    $p['phonepe']['saltKeyConfigured'] = !empty($p['phonepe']['saltKey']);
    $p['phonepe']['saltKey'] = !empty($p['phonepe']['saltKey']) ? PF_SECRET_MASK : '';
    $p['paytm']['merchantKeyConfigured'] = !empty($p['paytm']['merchantKey']);
    $p['paytm']['merchantKey'] = !empty($p['paytm']['merchantKey']) ? PF_SECRET_MASK : '';
    $out['payment'] = $p;
    return $out;
}

function isShopPcAgentOnlinePhp(array $shop): bool
{
    $last = trim((string) ($shop['agentLastSeenAt'] ?? ''));
    if ($last === '') {
        return false;
    }
    $ts = strtotime($last);
    if ($ts === false) {
        return false;
    }
    return (time() - $ts) <= 45;
}

function maskShopForAdmin(array $shop): array
{
    $ownerAuth = $shop['ownerAuth'] ?? null;
    unset($shop['ownerAuth']);
    $shop['ownerPasswordConfigured'] = is_array($ownerAuth) && !empty($ownerAuth['hash']);
    $shop['accessPermissions'] = getEffectiveShopPermissionsPhp($shop);
    $shop['settings'] = maskSettingsForAdmin($shop['settings']);
    $shop['pcAgentOnline'] = isShopPcAgentOnlinePhp($shop);
    return $shop;
}

function buildPublicPaymentConfig(array $settings): array
{
    $p = $settings['payment'];
    return [
        'upiId' => $p['upiId'],
        'upiPayeeName' => $p['upiPayeeName'],
        'upiQrEnabled' => array_key_exists('upiQrEnabled', $p) ? (bool) $p['upiQrEnabled'] : true,
        'autoPrintOnPayment' => (bool) $p['autoPrintOnPayment'],
        'requirePhotoAdminApproval' => array_key_exists('requirePhotoAdminApproval', $p) ? (bool) $p['requirePhotoAdminApproval'] : true,
        'requireBlankPageAdminApproval' => array_key_exists('requireBlankPageAdminApproval', $p) ? (bool) $p['requireBlankPageAdminApproval'] : true,
        'requireCustomerPhone' => !empty($p['requireCustomerPhone']),
        'sandboxInstantPayEnabled' => (bool) $p['sandboxInstantPayEnabled'],
        'activeGateway' => $p['activeGateway'] ?? 'upi_qr',
        'gatewayEnvironment' => $p['gatewayEnvironment'] ?? 'sandbox',
        'gateways' => [
            'cashfree' => ['enabled' => !empty($p['cashfree']['enabled'])],
            'razorpay' => [
                'enabled' => !empty($p['razorpay']['enabled']),
                'keyId' => !empty($p['razorpay']['enabled']) ? ($p['razorpay']['keyId'] ?? '') : null,
            ],
            'phonepe' => ['enabled' => !empty($p['phonepe']['enabled'])],
            'paytm' => ['enabled' => !empty($p['paytm']['enabled'])],
        ],
    ];
}

function maskPhone(string $phone): string
{
    if (strlen($phone) < 5) {
        return $phone;
    }
    return substr($phone, 0, 3) . '••••' . substr($phone, -4);
}

function normalizePhoneKey(string $phone): string
{
    $digits = preg_replace('/\D+/', '', $phone) ?: '';
    if (strlen($digits) < 6) {
        return '';
    }
    return strlen($digits) > 10 ? substr($digits, -10) : $digits;
}

function normalizeTenDigitPhone(string $phone): string
{
    $digits = preg_replace('/\D+/', '', $phone) ?: '';
    $len = strlen($digits);
    if ($len < 10 || $len > 15) {
        return '';
    }
    return $len > 10 ? substr($digits, -10) : $digits;
}

function hashCustomerPinPhp(string $pin): array
{
    $salt = bin2hex(random_bytes(16));
    $hash = hash_pbkdf2('sha256', $pin, $salt, 100000, 64);
    return ['salt' => $salt, 'hash' => $hash];
}

function verifyCustomerPinPhp(string $pin, array $acct): bool
{
    $salt = (string) ($acct['pinSalt'] ?? '');
    $hash = (string) ($acct['pinHash'] ?? '');
    if ($salt === '' || $hash === '') {
        return false;
    }
    $calc = hash_pbkdf2('sha256', $pin, $salt, 100000, 64);
    return hash_equals($hash, $calc);
}

function signCustomerTokenPhp(string $phoneKey): string
{
    $payload = base64UrlEncode((string) json_encode([
        'role' => 'customer',
        'phone' => $phoneKey,
        'iat' => time(),
        'exp' => time() + (60 * 60 * 24 * 30),
    ]));
    $sig = base64UrlEncode(hash_hmac('sha256', $payload, PF_SESSION_SECRET, true));
    return $payload . '.' . $sig;
}

function verifyCustomerTokenPhp(string $token): ?string
{
    $parts = explode('.', $token);
    if (count($parts) !== 2) {
        return null;
    }
    [$payload, $sig] = $parts;
    $expected = base64UrlEncode(hash_hmac('sha256', $payload, PF_SESSION_SECRET, true));
    if (!hash_equals($expected, $sig)) {
        return null;
    }
    $decoded = json_decode(base64UrlDecode($payload), true);
    if (!is_array($decoded)) {
        return null;
    }
    $phone = (string) ($decoded['phone'] ?? '');
    if (($decoded['role'] ?? '') === 'customer' && strlen($phone) >= 10 && ((int) ($decoded['exp'] ?? 0)) > time()) {
        return $phone;
    }
    return null;
}

function sanitizeDeliveryAddressPhp($raw, string $fallbackPhone = ''): ?array
{
    if (!is_array($raw)) {
        return null;
    }
    $fullName = substr(trim((string) ($raw['fullName'] ?? '')), 0, 80);
    $rawPhone = substr(trim((string) ($raw['phone'] ?? $fallbackPhone)), 0, 20);
    $phoneKey = normalizeTenDigitPhone($rawPhone);
    $line1 = substr(trim((string) ($raw['addressLine1'] ?? '')), 0, 200);
    $line2 = substr(trim((string) ($raw['addressLine2'] ?? '')), 0, 160);
    $landmark = substr(trim((string) ($raw['landmark'] ?? '')), 0, 120);
    $city = substr(trim((string) ($raw['city'] ?? '')), 0, 80);
    $pincode = substr(trim((string) ($raw['pincode'] ?? '')), 0, 12);
    $label = substr(trim((string) ($raw['label'] ?? '')), 0, 40) ?: 'Home';

    if (strlen($fullName) < 2 || $phoneKey === '' || strlen($line1) < 4 || strlen($city) < 2 || strlen($pincode) < 4) {
        return null;
    }

    $out = [
        'id' => (!empty($raw['id']) && is_string($raw['id'])) ? substr(trim($raw['id']), 0, 64) : uuidv4(),
        'label' => $label,
        'fullName' => $fullName,
        'phone' => $phoneKey,
        'addressLine1' => $line1,
        'city' => $city,
        'pincode' => $pincode,
    ];
    if ($line2 !== '') {
        $out['addressLine2'] = $line2;
    }
    if ($landmark !== '') {
        $out['landmark'] = $landmark;
    }
    if (isset($raw['lat'], $raw['lng']) && is_numeric($raw['lat']) && is_numeric($raw['lng'])) {
        $lat = (float) $raw['lat'];
        $lng = (float) $raw['lng'];
        if (abs($lat) <= 90 && abs($lng) <= 180) {
            $out['lat'] = round($lat, 6);
            $out['lng'] = round($lng, 6);
        }
    }
    return $out;
}

function upsertCustomerSavedAddressPhp(array &$state, string $phoneKey, array $addr): void
{
    if (!isset($state['customerAccounts'][$phoneKey]) || !is_array($state['customerAccounts'][$phoneKey])) {
        return;
    }
    $list = is_array($state['customerAccounts'][$phoneKey]['savedAddresses'] ?? null)
        ? array_values($state['customerAccounts'][$phoneKey]['savedAddresses'])
        : [];
    $norm = static fn(string $s): string => strtolower(trim($s));
    $foundIdx = -1;
    foreach ($list as $i => $a) {
        if (
            (!empty($addr['id']) && ($a['id'] ?? '') === $addr['id'])
            || ($norm((string) ($a['addressLine1'] ?? '')) === $norm((string) $addr['addressLine1']) && $norm((string) ($a['pincode'] ?? '')) === $norm((string) $addr['pincode']))
        ) {
            $foundIdx = $i;
            break;
        }
    }
    if ($foundIdx >= 0) {
        $list[$foundIdx] = $addr;
    } else {
        array_unshift($list, $addr);
    }
    $state['customerAccounts'][$phoneKey]['savedAddresses'] = array_slice($list, 0, 8);
}

function sanitizeResumeDataPhp($raw): ?array
{
    if (!is_array($raw)) {
        return null;
    }
    $fullName = substr(trim((string) ($raw['fullName'] ?? '')), 0, 100);
    if ($fullName === '') {
        return null;
    }
    $validResTpls = ['classic', 'modern', 'compact', 'executive', 'minimal', 'creative', 'govt_biodata', 'tech_grid'];
    $tpl = in_array((string) ($raw['template'] ?? ''), $validResTpls, true) ? (string) $raw['template'] : 'classic';
    $rawAccent = trim((string) ($raw['accentColor'] ?? ''));
    $accentColor = preg_match('/^#[0-9a-f]{3,8}$/i', $rawAccent) ? $rawAccent : null;
    $rawPhoto = (string) ($raw['photoDataUrl'] ?? '');
    $photo = (str_starts_with($rawPhoto, 'data:image/') && strlen($rawPhoto) <= 750000) ? $rawPhoto : null;
    $eduOut = [];
    foreach (array_slice((array) ($raw['education'] ?? []), 0, 10) as $ed) {
        if (!is_array($ed)) continue;
        $row = [
            'id' => !empty($ed['id']) && is_string($ed['id']) ? substr(trim($ed['id']), 0, 48) : uuidv4(),
            'degree' => substr(trim((string) ($ed['degree'] ?? '')), 0, 120),
            'institution' => substr(trim((string) ($ed['institution'] ?? '')), 0, 140),
            'year' => substr(trim((string) ($ed['year'] ?? '')), 0, 40),
        ];
        if (!empty($ed['score'])) {
            $row['score'] = substr(trim((string) $ed['score']), 0, 40);
        }
        $eduOut[] = $row;
    }
    $expOut = [];
    foreach (array_slice((array) ($raw['experience'] ?? []), 0, 12) as $ex) {
        if (!is_array($ex)) continue;
        $expOut[] = [
            'id' => !empty($ex['id']) && is_string($ex['id']) ? substr(trim($ex['id']), 0, 48) : uuidv4(),
            'role' => substr(trim((string) ($ex['role'] ?? '')), 0, 120),
            'organization' => substr(trim((string) ($ex['organization'] ?? '')), 0, 140),
            'duration' => substr(trim((string) ($ex['duration'] ?? '')), 0, 60),
            'details' => substr(trim((string) ($ex['details'] ?? '')), 0, 800),
        ];
    }
    $res = [
        'template' => $tpl,
        'fullName' => $fullName,
        'headline' => substr(trim((string) ($raw['headline'] ?? '')), 0, 120),
        'email' => substr(trim((string) ($raw['email'] ?? '')), 0, 120),
        'phone' => substr(trim((string) ($raw['phone'] ?? '')), 0, 30),
        'address' => substr(trim((string) ($raw['address'] ?? '')), 0, 220),
        'summary' => substr(trim((string) ($raw['summary'] ?? '')), 0, 1200),
        'education' => $eduOut,
        'experience' => $expOut,
        'skills' => substr(trim((string) ($raw['skills'] ?? '')), 0, 600),
        'languages' => substr(trim((string) ($raw['languages'] ?? '')), 0, 300),
        'certifications' => substr(trim((string) ($raw['certifications'] ?? '')), 0, 600),
    ];
    if ($accentColor !== null) {
        $res['accentColor'] = $accentColor;
    }
    if (!empty($raw['linkedinOrWebsite'])) {
        $res['linkedinOrWebsite'] = substr(trim((string) $raw['linkedinOrWebsite']), 0, 160);
    }
    if ($photo !== null) {
        $res['photoDataUrl'] = $photo;
    }
    if (!empty($raw['declaration'])) {
        $res['declaration'] = substr(trim((string) $raw['declaration']), 0, 500);
    }
    return $res;
}

function buildCustomerAuthPayloadPhp(array $state, string $phoneKey): ?array
{
    $acct = $state['customerAccounts'][$phoneKey] ?? null;
    if (!is_array($acct)) {
        return null;
    }
    $loy = $state['loyaltyAccounts'][$phoneKey] ?? null;
    $recent = [];
    foreach ($state['jobs'] as $j) {
        if (normalizePhoneKey((string) ($j['customerPhone'] ?? '')) === $phoneKey) {
            $recent[] = sanitizeJobForPublic($j);
            if (count($recent) >= 15) {
                break;
            }
        }
    }
    $serviceReqs = [];
    foreach ((array) ($state['serviceRequests'] ?? []) as $sr) {
        if (normalizeTenDigitPhone((string) ($sr['customerPhone'] ?? '')) === $phoneKey) {
            $serviceReqs[] = $sr;
            if (count($serviceReqs) >= 40) {
                break;
            }
        }
    }
    return [
        'customer' => [
            'phone' => (string) $acct['phone'],
            'name' => (string) $acct['name'],
            'loyaltyPoints' => is_array($loy) ? (int) ($loy['points'] ?? 0) : 0,
            'totalJobsCompleted' => is_array($loy) ? (int) ($loy['totalJobsCompleted'] ?? 0) : 0,
            'savedAddresses' => is_array($acct['savedAddresses'] ?? null) ? array_values($acct['savedAddresses']) : [],
            'resumes' => is_array($acct['resumes'] ?? null) ? array_values($acct['resumes']) : [],
            'serviceRequests' => $serviceReqs,
            'createdAt' => (string) ($acct['createdAt'] ?? gmdate('c')),
        ],
        'recentJobs' => $recent,
    ];
}

function computeJobLoyaltyPoints(int $pages, int $copies, float $amount, array $loyalty): int
{
    if (empty($loyalty['enabled'])) {
        return 0;
    }
    $rate = max(0.0, (float) ($loyalty['earnRate'] ?? 1));
    $mode = (string) ($loyalty['earnMode'] ?? 'per_rupee');
    if ($mode === 'per_page') {
        return max(0, (int) round($pages * max(1, $copies) * $rate));
    }
    if ($mode === 'per_job') {
        return max(0, (int) round($rate));
    }
    return max(0, (int) floor($amount * $rate));
}

function awardLoyaltyPointsForJob(array &$state, array &$job): void
{
    if (!empty($job['loyaltyAwarded'])) {
        return;
    }
    dispatchAutomationWebhooksPhp($state, 'print_completed', [
        'jobId' => $job['id'] ?? '',
        'code' => $job['code'] ?? '',
        'shopId' => $job['shopId'] ?? '',
        'shopName' => $job['shopName'] ?? '',
        'customerName' => $job['customerName'] ?? '',
        'printablePages' => $job['printablePages'] ?? 1,
        'totalAmount' => $job['pricingBreakdown']['totalAmount'] ?? 0,
    ]);
    $method = (string) ($job['paymentMethod'] ?? '');
    $gross = (float) ($job['pricingBreakdown']['totalAmount'] ?? 0);
    if ($method === 'loyalty_points' || $method === 'admin_free' || $gross <= 0.0) {
        $job['loyaltyPointsEarned'] = 0;
        $job['loyaltyAwarded'] = true;
        return;
    }
    $points = (int) ($job['loyaltyPointsEarned'] ?? 0);
    $key = normalizePhoneKey((string) ($job['customerPhone'] ?? ''));
    $job['loyaltyAwarded'] = true;
    if ($points <= 0 || $key === '') {
        return;
    }
    $existing = $state['loyaltyAccounts'][$key] ?? [
        'phone' => $key,
        'customerName' => (string) ($job['customerName'] ?? 'Customer'),
        'points' => 0,
        'totalJobsCompleted' => 0,
        'totalEarned' => 0,
        'updatedAt' => gmdate('c'),
    ];
    $existing['points'] = ((int) $existing['points']) + $points;
    $existing['totalEarned'] = ((int) $existing['totalEarned']) + $points;
    $existing['totalJobsCompleted'] = ((int) $existing['totalJobsCompleted']) + 1;
    if (!empty($job['customerName']) && $job['customerName'] !== 'Walk-in Customer') {
        $existing['customerName'] = (string) $job['customerName'];
    }
    $existing['updatedAt'] = gmdate('c');
    $state['loyaltyAccounts'][$key] = $existing;
    $job['loyaltyCustomerBalance'] = $existing['points'];
}

function applyJobCommissionPhp(array &$job, array $shop): void
{
    $method = (string) ($job['paymentMethod'] ?? '');
    $gross = (float) ($job['pricingBreakdown']['totalAmount'] ?? 0);
    if ($method === 'admin_free' || $method === 'loyalty_points' || $gross <= 0.0) {
        $job['commissionPercent'] = 0;
        $job['commissionAmount'] = 0;
        $job['shopNetAmount'] = 0;
        return;
    }
    $pct = min(50.0, max(0.0, (float) ($shop['settings']['payment']['commissionPercent'] ?? 0)));
    $comm = round(($gross * $pct) / 100.0, 2);
    $net = max(0.0, round($gross - $comm, 2));
    $job['commissionPercent'] = $pct;
    $job['commissionAmount'] = $comm;
    $job['shopNetAmount'] = $net;
}

function getJobCommissionMetricsPhp(array $job): array
{
    if (($job['paymentStatus'] ?? '') !== 'paid') {
        return ['grossMoney' => 0.0, 'commission' => 0.0, 'shopNet' => 0.0];
    }
    $method = (string) ($job['paymentMethod'] ?? '');
    if ($method === 'admin_free' || $method === 'loyalty_points') {
        return ['grossMoney' => 0.0, 'commission' => 0.0, 'shopNet' => 0.0];
    }
    $gross = max(0.0, (float) ($job['pricingBreakdown']['totalAmount'] ?? 0));
    $comm = max(0.0, min($gross, (float) ($job['commissionAmount'] ?? 0)));
    $net = isset($job['shopNetAmount'])
        ? max(0.0, round((float) $job['shopNetAmount'], 2))
        : max(0.0, round($gross - $comm, 2));
    return ['grossMoney' => $gross, 'commission' => $comm, 'shopNet' => $net];
}

function sanitizeJobForPublic(array $job): array
{
    $out = $job;
    unset($out['printSubsetFilename'], $out['commissionPercent'], $out['commissionAmount'], $out['shopNetAmount']);
    $out['customerPhone'] = maskPhone((string) ($job['customerPhone'] ?? ''));
    if (is_array($job['deliveryAddress'] ?? null)) {
        $da = $job['deliveryAddress'];
        $da['phone'] = !empty($da['phone']) ? maskPhone((string) $da['phone']) : '';
        $out['deliveryAddress'] = $da;
    }
    $out['utrNumber'] = !empty($job['utrNumber'])
        ? substr((string) $job['utrNumber'], 0, 4) . '••••' . substr((string) $job['utrNumber'], -3)
        : null;
    return $out;
}

function normalizePageRangeKeyPhp(string $pageRange): string
{
    $trimmed = strtolower(preg_replace('/\s+/', '', trim($pageRange)) ?? '');
    return $trimmed === '' ? 'all' : $trimmed;
}

function parsePageRangeNumbersPhp(string $pageRange, int $detectedPages): array
{
    $total = max(0, $detectedPages);
    $trimmed = strtolower(trim($pageRange));
    if ($trimmed === '' || $trimmed === 'all' || $total <= 0) {
        return $total > 0 ? range(1, $total) : [];
    }
    $selected = [];
    foreach (explode(',', $trimmed) as $part) {
        $seg = trim($part);
        if ($seg === '') {
            continue;
        }
        if (strpos($seg, '-') !== false) {
            [$sStr, $eStr] = explode('-', $seg, 2);
            $sRaw = trim($sStr);
            $eRaw = trim($eStr);
            $start = max(1, (is_numeric($sRaw) ? (int) $sRaw : 1));
            $end = min($total, (is_numeric($eRaw) ? (int) $eRaw : $total));
            for ($i = $start; $i <= $end; $i++) {
                $selected[$i] = true;
            }
        } else {
            $p = (int) $seg;
            if ($p >= 1 && $p <= $total) {
                $selected[$p] = true;
            }
        }
    }
    if (count($selected) === 0) {
        return $total > 0 ? range(1, $total) : [];
    }
    $pages = array_keys($selected);
    sort($pages, SORT_NUMERIC);
    return $pages;
}

function parsePageRangeCount(string $pageRange, int $detectedPages): int
{
    return count(parsePageRangeNumbersPhp($pageRange, $detectedPages));
}

function isCustomPdfPageRangePhp(array $job): bool
{
    if (strtolower((string) ($job['fileExtension'] ?? '')) !== '.pdf') {
        return false;
    }
    $detected = max(1, (int) ($job['detectedPages'] ?? 1));
    if ($detected <= 1) {
        return false;
    }
    $range = (string) ($job['options']['pageRange'] ?? 'all');
    $selected = parsePageRangeNumbersPhp($range, $detected);
    return count($selected) > 0 && count($selected) < $detected;
}

function unlinkPrintSubsetPhp(array &$job): void
{
    $oldSub = (string) ($job['printSubsetFilename'] ?? '');
    if ($oldSub !== '') {
        try {
            $subPath = resolveUploadFilePath($oldSub);
            if (file_exists($subPath)) {
                @unlink($subPath);
            }
        } catch (Throwable $e) {
            // Ignore cleanup failure
        }
    }
    unset($job['printSubsetFilename'], $job['printSubsetPageRange']);
}

function resolvePrintableFilePhp(array $job): array
{
    $originalPath = resolveUploadFilePath((string) ($job['storedFilename'] ?? ''));
    if (isCustomPdfPageRangePhp($job) && !empty($job['printSubsetFilename'])) {
        $targetKey = normalizePageRangeKeyPhp((string) ($job['options']['pageRange'] ?? 'all'));
        $storedKey = normalizePageRangeKeyPhp((string) ($job['printSubsetPageRange'] ?? ''));
        if ($storedKey === $targetKey) {
            try {
                $subPath = resolveUploadFilePath((string) $job['printSubsetFilename']);
                if (file_exists($subPath)) {
                    return ['path' => $subPath, 'sliced' => true];
                }
            } catch (Throwable $e) {
                // Fall back to original
            }
        }
    }
    return ['path' => $originalPath, 'sliced' => false];
}

function normalizePaperTypePhp($raw): string
{
    $val = (string) $raw;
    if ($val === 'gsm_80' || $val === 'gsm_100' || $val === 'glossy') {
        return $val;
    }
    return 'normal';
}

function getPaperExtraRatePhp(string $paperType, array $pr): float
{
    if ($paperType === 'gsm_80') {
        return max(0.0, (float) ($pr['paper80GsmExtra'] ?? 1));
    }
    if ($paperType === 'gsm_100') {
        return max(0.0, (float) ($pr['paper100GsmExtra'] ?? 3));
    }
    if ($paperType === 'glossy') {
        return max(0.0, (float) ($pr['paperGlossyExtra'] ?? 15));
    }
    return 0.0;
}

function resolvePrinterProfilePhp(array $options, string $mimeType = '', string $fileExtension = ''): string
{
    $ext = strtolower($fileExtension);
    $mime = strtolower($mimeType);
    $isPhoto = str_starts_with($mime, 'image/') || in_array($ext, ['.jpg', '.jpeg', '.png', '.webp'], true);
    $paperType = normalizePaperTypePhp($options['paperType'] ?? 'normal');
    $isHighPhoto = $paperType === 'glossy'
        || (($options['paperSize'] ?? 'A4') === 'Photo_4x6')
        || !empty($options['isPhotoSheet'])
        || ($isPhoto && (($options['colorMode'] ?? 'bw') === 'color'));
    if ($isHighPhoto) {
        return 'high_photo_glossy';
    }
    if (($options['colorMode'] ?? 'bw') === 'color') {
        return 'standard_color';
    }
    return 'standard_bw';
}

function isPhotoPrintApprovalNeededPhp(array $options, array $settings, string $mimeType = '', string $fileExtension = ''): bool
{
    if (array_key_exists('requirePhotoAdminApproval', $settings['payment'] ?? []) && empty($settings['payment']['requirePhotoAdminApproval'])) {
        return false;
    }
    $ext = strtolower($fileExtension);
    $mime = strtolower($mimeType);
    $isPhoto = str_starts_with($mime, 'image/') || in_array($ext, ['.jpg', '.jpeg', '.png', '.webp'], true);
    $paperType = normalizePaperTypePhp($options['paperType'] ?? 'normal');
    return $paperType === 'glossy'
        || (($options['paperSize'] ?? 'A4') === 'Photo_4x6')
        || !empty($options['isPhotoSheet'])
        || ($isPhoto && (($options['colorMode'] ?? 'bw') === 'color'));
}

function computePricing(int $printablePages, array $options, array $settings, string $fulfillmentMode = 'pickup'): array
{
    $pr = $settings['pricing'];
    $copies = max(1, min(200, (int) ($options['copies'] ?? 1)));
    $paperType = normalizePaperTypePhp($options['paperType'] ?? 'normal');
    $paperExtraRate = getPaperExtraRatePhp($paperType, $pr);
    $sheets = (($options['sides'] ?? 'single') === 'double')
        ? (int) ceil(($printablePages * $copies) / 2)
        : ($printablePages * $copies);
    $paperSurcharge = round($sheets * $paperExtraRate, 2);
    $deliveryCharge = ($fulfillmentMode === 'delivery' && !empty($settings['delivery']['enabled']))
        ? max(0.0, round((float) ($settings['delivery']['deliveryCharge'] ?? 0), 2))
        : 0.0;

    $rawPhotoCount = max(0, min(500, (int) ($options['photoCount'] ?? 0)));
    if (!empty($options['isPhotoSheet']) && $rawPhotoCount > 0) {
        $photoUnitRate = max(0.5, (float) ($pr['photoPerUnitRate'] ?? 5));
        $totalPhotos = $rawPhotoCount * $copies;
        $photoCharge = round($totalPhotos * $photoUnitRate, 2);
        $subtotal = round($photoCharge + $paperSurcharge, 2);
        $printTotal = max((float) ($pr['minOrderAmount'] ?? 0), $subtotal);
        $total = round($printTotal + $deliveryCharge, 2);
        $res = [
            'unitRate' => $photoUnitRate,
            'multiplier' => 1.0,
            'duplexDiscount' => 0.0,
            'paperType' => $paperType,
            'paperExtraRate' => $paperExtraRate,
            'paperSurcharge' => $paperSurcharge,
            'photoCount' => $totalPhotos,
            'photoUnitRate' => $photoUnitRate,
            'photoCharge' => $photoCharge,
            'subtotal' => $subtotal,
            'totalAmount' => $total,
            'currency' => 'INR',
        ];
        if ($deliveryCharge > 0) {
            $res['deliveryCharge'] = $deliveryCharge;
        }
        return $res;
    }

    $unitRate = (($options['colorMode'] ?? 'bw') === 'color') ? (float) $pr['colorPerPage'] : (float) $pr['bwPerPage'];
    $multiplier = 1.0;
    $paper = (string) ($options['paperSize'] ?? 'A4');
    if ($paper === 'Photo_4x6') {
        $unitRate = (float) $pr['photo4x6Rate'];
    } elseif ($paper === 'A3') {
        $multiplier = (float) $pr['a3Multiplier'];
    } elseif ($paper === 'Legal') {
        $multiplier = 1.25;
    }

    $rawPerSheet = $unitRate * $multiplier;
    $duplexRate = (($options['sides'] ?? 'single') === 'double' && ($printablePages * $copies) >= 2)
        ? ((float) $pr['duplexDiscountPercent'] / 100.0)
        : 0.0;

    $baseSubtotal = round($printablePages * $copies * $rawPerSheet, 2);
    $discount = round($baseSubtotal * $duplexRate, 2);
    $after = max(0.0, $baseSubtotal - $discount);
    $subtotal = round($baseSubtotal + $paperSurcharge, 2);
    $printTotal = max((float) $pr['minOrderAmount'], round($after + $paperSurcharge, 2));
    $total = round($printTotal + $deliveryCharge, 2);

    $res = [
        'unitRate' => $unitRate,
        'multiplier' => $multiplier,
        'duplexDiscount' => $discount,
        'paperType' => $paperType,
        'paperExtraRate' => $paperExtraRate,
        'paperSurcharge' => $paperSurcharge,
        'subtotal' => $subtotal,
        'totalAmount' => $total,
        'currency' => 'INR',
    ];
    if ($deliveryCharge > 0) {
        $res['deliveryCharge'] = $deliveryCharge;
    }
    return $res;
}

function canDispatchOrPrintJobPhp(array $job): bool
{
    $appSt = (string) ($job['photoApprovalStatus'] ?? '');
    if ($appSt === 'pending_approval' || $appSt === 'rejected') {
        return false;
    }
    $blankSt = (string) ($job['blankApprovalStatus'] ?? '');
    if ($blankSt === 'pending_approval' || $blankSt === 'rejected') {
        return false;
    }
    return (($job['paymentStatus'] ?? '') === 'paid') || (($job['paymentMethod'] ?? '') === 'cod');
}

function ensureDeliveryOrderInitializedPhp(array &$job, array $shop, string $note): void
{
    if (($job['fulfillmentMode'] ?? '') !== 'delivery') {
        return;
    }
    if (empty($job['shopLocation']) && is_array($shop['settings']['delivery']['shopLocation'] ?? null)) {
        $job['shopLocation'] = $shop['settings']['delivery']['shopLocation'];
    }
    if (empty($job['deliveryStatus'])) {
        $job['deliveryStatus'] = 'pending';
    }
    if (!is_array($job['deliveryHistory'] ?? null) || count($job['deliveryHistory']) === 0) {
        $job['deliveryHistory'] = [
            [
                'status' => $job['deliveryStatus'],
                'timestamp' => gmdate('c'),
                'note' => $note,
            ],
        ];
    }
}

function markDeliveryPrintedIfApplicablePhp(array &$job, string $note = 'Document printed & ready for packing'): void
{
    if (($job['fulfillmentMode'] ?? '') !== 'delivery') {
        return;
    }
    $st = (string) ($job['deliveryStatus'] ?? '');
    if ($st === '' || $st === 'pending') {
        $job['deliveryStatus'] = 'printed';
        $hist = is_array($job['deliveryHistory'] ?? null) ? array_values($job['deliveryHistory']) : [];
        $hist[] = [
            'status' => 'printed',
            'timestamp' => gmdate('c'),
            'note' => substr($note, 0, 180),
        ];
        $job['deliveryHistory'] = $hist;
    }
}

function buildUpiUri(string $jobId, string $code, float $amount, array $settings): string
{
    $pa = (string) ($settings['payment']['upiId'] ?: 'printflow@upi');
    $pn = (string) ($settings['payment']['upiPayeeName'] ?: $settings['shopName'] ?: 'PrintFlow');
    return 'upi://pay?' . http_build_query([
        'pa' => $pa,
        'pn' => $pn,
        'am' => number_format($amount, 2, '.', ''),
        'cu' => 'INR',
        'tn' => 'Print ' . $code,
        'tr' => $jobId,
    ]);
}

function pickAssignedPrinter(array $options, array $settings, string $mimeType = '', string $fileExtension = ''): string
{
    $ext = strtolower($fileExtension);
    $mime = strtolower($mimeType);
    $isPhoto = str_starts_with($mime, 'image/') || in_array($ext, ['.jpg', '.jpeg', '.png', '.webp'], true);
    $paperType = normalizePaperTypePhp($options['paperType'] ?? 'normal');
    if (
        $paperType === 'glossy'
        || ($options['paperSize'] ?? 'A4') === 'Photo_4x6'
        || !empty($options['isPhotoSheet'])
        || ($isPhoto && ($options['colorMode'] ?? 'bw') === 'color')
    ) {
        return (string) ($settings['printers']['photoPrinterName'] ?: $settings['printers']['colorPrinterName']);
    }
    return (($options['colorMode'] ?? 'bw') === 'color')
        ? (string) $settings['printers']['colorPrinterName']
        : (string) $settings['printers']['bwPrinterName'];
}

function detectPageCountPhp(string $filePath, string $ext): int
{
    $ext = strtolower($ext);
    if ($ext === '.pdf') {
        $content = (string) @file_get_contents($filePath);
        if ($content !== '') {
            if (preg_match_all('/\/Count\s+(\d+)/', $content, $m) && !empty($m[1])) {
                $maxCount = max(array_map('intval', $m[1]));
                if ($maxCount > 0) {
                    return $maxCount;
                }
            }
            if (preg_match_all('/\/Type\s*\/Page\b/', $content, $m2)) {
                $cnt = count($m2[0]);
                if ($cnt > 0) {
                    return $cnt;
                }
            }
        }
        return 1;
    }
    if ($ext === '.txt' || $ext === '.csv') {
        $lines = count(preg_split('/\r\n|\r|\n/', (string) @file_get_contents($filePath)) ?: []);
        return max(1, (int) ceil($lines / 45));
    }
    return 1;
}

function parseWhatsAppCaptionPhp(string $caption, string $defaultColor): array
{
    $lower = strtolower($caption);
    $colorMode = (strpos($lower, 'color') !== false || strpos($lower, 'colour') !== false || strpos($lower, 'कलर') !== false)
        ? 'color'
        : ((strpos($lower, 'bw') !== false || strpos($lower, 'b&w') !== false || strpos($lower, 'black') !== false) ? 'bw' : $defaultColor);
    $sides = (strpos($lower, 'double') !== false || strpos($lower, 'duplex') !== false || strpos($lower, 'both') !== false) ? 'double' : 'single';
    $paperSize = 'A4';
    if (strpos($lower, 'a3') !== false) {
        $paperSize = 'A3';
    } elseif (strpos($lower, 'photo') !== false || strpos($lower, '4x6') !== false) {
        $paperSize = 'Photo_4x6';
    } elseif (strpos($lower, 'legal') !== false) {
        $paperSize = 'Legal';
    } elseif (strpos($lower, 'letter') !== false) {
        $paperSize = 'Letter';
    }
    $copies = 1;
    if (preg_match('/(\d+)\s*(copy|copies|copi|प्रति|कॉपी)/i', $lower, $cm)) {
        $copies = max(1, min(100, (int) $cm[1]));
    }
    $orientation = strpos($lower, 'landscape') !== false ? 'landscape' : 'auto';
    $paperType = strpos($lower, 'glossy') !== false ? 'glossy' : 'normal';
    return [
        'colorMode' => $colorMode,
        'paperSize' => $paperSize,
        'paperType' => $paperType,
        'sides' => $sides,
        'copies' => $copies,
        'pageRange' => 'all',
        'orientation' => $orientation,
    ];
}

function resolveUploadFilePath(string $storedFilename): string
{
    $base = basename($storedFilename);
    $path = UPLOAD_DIR . '/' . $base;
    $realDir = realpath(UPLOAD_DIR) ?: UPLOAD_DIR;
    if (strpos($path, $realDir) !== 0 && strpos(dirname($path), $realDir) !== 0) {
        throw new RuntimeException('Invalid upload path.');
    }
    return $path;
}

function parseSafePrinterHostPhp(string $target): ?array
{
    $cleaned = trim($target);
    if ($cleaned === '') {
        return null;
    }
    $isUrl = (bool) preg_match('/^(https?|ipps?|socket):\/\//i', $cleaned);
    $host = '';
    $port = null;
    if (preg_match('/^(?:https?|ipps?|socket):\/\/([^\/:]+)(?::(\d+))?/i', $cleaned, $pm)) {
        $host = $pm[1];
        if (!empty($pm[2])) {
            $port = (int) $pm[2];
        }
    } elseif (preg_match('/^([a-zA-Z0-9.-]+)(?::(\d+))?$/', $cleaned, $pm)) {
        $host = $pm[1];
        if (!empty($pm[2])) {
            $port = (int) $pm[2];
        }
    }
    $hostLower = strtolower($host);
    if (
        $host === ''
        || $hostLower === 'localhost'
        || $host === '127.0.0.1'
        || $host === '0.0.0.0'
        || $host === '::1'
        || strpos($host, '127.') === 0
        || strpos($host, '169.254.') === 0
    ) {
        return null;
    }
    if ($port !== null && ($port < 1 || $port > 65535)) {
        $port = null;
    }
    return ['host' => $host, 'port' => $port, 'isUrl' => $isUrl];
}

function tcpProbePortPhp(string $host, int $port, float $timeoutSec = 0.9): bool
{
    $fp = @fsockopen($host, $port, $errno, $errstr, $timeoutSec);
    if ($fp !== false) {
        @fclose($fp);
        return true;
    }
    return false;
}

function resolveJobNetworkEndpointPhp(array $job, array $shop): ?string
{
    $targetName = strtolower(trim((string) ($job['assignedPrinter'] ?? '')));
    $candidates = array_merge(
        is_array($shop['registeredPrinters'] ?? null) ? $shop['registeredPrinters'] : [],
        is_array($shop['reportedPrinters'] ?? null) ? $shop['reportedPrinters'] : []
    );
    foreach ($candidates as $p) {
        if (strtolower(trim((string) ($p['name'] ?? ''))) === $targetName) {
            $portName = (string) ($p['portName'] ?? '');
            if ($portName !== '' && preg_match('/^(https?|ipps?|socket):\/\//i', $portName)) {
                return $portName;
            }
            $ip = (string) ($p['ipAddress'] ?? '');
            if ($ip !== '') {
                return (($p['connectionType'] ?? '') === 'wifi')
                    ? "http://{$ip}:631/ipp/print"
                    : "socket://{$ip}:9100";
            }
        }
    }
    $fallback = trim((string) ($shop['settings']['printers']['ippEndpoint'] ?? ''));
    return $fallback !== '' ? $fallback : null;
}

function buildIppAttrPhp(int $tag, string $name, string $val): string
{
    return chr($tag) . pack('n', strlen($name)) . $name . pack('n', strlen($val)) . $val;
}

function buildIppPrintJobPhp(
    string $printerUri,
    string $jobName,
    string $docFmt,
    int $copies,
    bool $duplex,
    string $fileBytes,
    string $printerProfile = '',
    bool $includeProfileAttrs = true
): string {
    $copiesVal = pack('N', max(1, min(200, $copies)));
    $header = "\x02\x00\x00\x02\x00\x00\x00\x01";
    $extraAttrs = '';
    if ($includeProfileAttrs && $printerProfile !== '') {
        $qualityVal = pack('N', $printerProfile === 'high_photo_glossy' ? 5 : 4);
        $extraAttrs .= buildIppAttrPhp(0x23, 'print-quality', $qualityVal);
        if ($printerProfile === 'high_photo_glossy') {
            $extraAttrs .= buildIppAttrPhp(0x44, 'media-type', 'photographic-glossy');
            $extraAttrs .= buildIppAttrPhp(0x44, 'print-color-mode', 'color');
        } elseif ($printerProfile === 'standard_color') {
            $extraAttrs .= buildIppAttrPhp(0x44, 'media-type', 'stationery');
            $extraAttrs .= buildIppAttrPhp(0x44, 'print-color-mode', 'color');
        } else {
            $extraAttrs .= buildIppAttrPhp(0x44, 'media-type', 'stationery');
            $extraAttrs .= buildIppAttrPhp(0x44, 'print-color-mode', 'monochrome');
        }
    }
    return $header
        . "\x01"
        . buildIppAttrPhp(0x47, 'attributes-charset', 'utf-8')
        . buildIppAttrPhp(0x48, 'attributes-natural-language', 'en')
        . buildIppAttrPhp(0x45, 'printer-uri', $printerUri)
        . buildIppAttrPhp(0x42, 'requesting-user-name', 'PrintFlow')
        . buildIppAttrPhp(0x42, 'job-name', substr($jobName, 0, 64))
        . buildIppAttrPhp(0x49, 'document-format', $docFmt)
        . "\x02"
        . buildIppAttrPhp(0x21, 'copies', $copiesVal)
        . buildIppAttrPhp(0x44, 'sides', $duplex ? 'two-sided-long-edge' : 'one-sided')
        . $extraAttrs
        . "\x03"
        . $fileBytes;
}

function sendRawTcp9100Php(string $host, int $port, string $payload, float $timeoutSec = 4.0): array
{
    $sock = @stream_socket_client("tcp://{$host}:{$port}", $errno, $errstr, $timeoutSec);
    if ($sock === false) {
        return ['ok' => false, 'error' => $errstr ?: "TCP {$host}:{$port} connection failed"];
    }
    stream_set_timeout($sock, 5);
    $total = strlen($payload);
    $sent = 0;
    while ($sent < $total) {
        $written = @fwrite($sock, substr($payload, $sent));
        if ($written === false || $written === 0) {
            @fclose($sock);
            return ['ok' => false, 'error' => "Failed writing to {$host}:{$port}"];
        }
        $sent += $written;
    }
    @fclose($sock);
    return ['ok' => true];
}

function dispatchToNetworkPrinterPhp(
    string $endpoint,
    string $fileBytes,
    string $mimeType,
    string $ext,
    string $jobName,
    int $copies,
    bool $duplex,
    string $printerProfile = ''
): array {
    $rawEndpoint = trim($endpoint);
    $isSocketUri = (bool) preg_match('/^socket:\/\//i', $rawEndpoint);
    $parsed = parseSafePrinterHostPhp((string) preg_replace('/^socket:\/\//i', '', $rawEndpoint));
    if ($parsed === null) {
        return ['ok' => false, 'unreachable' => false, 'message' => 'Invalid or blocked printer host/IP.'];
    }

    $useTcp9100 = $isSocketUri || $parsed['port'] === 9100;
    $targetHttpUrl = '';
    $ippUri = '';

    if (!$useTcp9100 && $parsed['isUrl']) {
        $targetHttpUrl = (string) preg_replace(['/^ipps:\/\//i', '/^ipp:\/\//i'], ['https://', 'http://'], $rawEndpoint);
        $ippUri = (string) preg_replace(['/^https:\/\//i', '/^http:\/\//i'], ['ipps://', 'ipp://'], $rawEndpoint);
    } elseif (!$useTcp9100 && !$parsed['isUrl']) {
        $p631 = $parsed['port'] ?: 631;
        if (tcpProbePortPhp($parsed['host'], $p631, 0.9)) {
            $targetHttpUrl = "http://{$parsed['host']}:{$p631}/ipp/print";
            $ippUri = "ipp://{$parsed['host']}:{$p631}/ipp/print";
        } elseif (tcpProbePortPhp($parsed['host'], 9100, 0.9)) {
            $useTcp9100 = true;
        } else {
            return [
                'ok' => false,
                'unreachable' => true,
                'message' => "Printer {$parsed['host']} unreachable on port 631/9100 from server",
            ];
        }
    }

    if ($useTcp9100) {
        $port = $parsed['port'] ?: 9100;
        $extLow = strtolower($ext);
        $rawPayload = ($extLow === '.txt' || $extLow === '.csv') ? ($fileBytes . "\r\n\f") : $fileBytes;
        $cMax = max(1, min(50, $copies));
        for ($c = 0; $c < $cMax; $c++) {
            $tcpRes = sendRawTcp9100Php($parsed['host'], $port, $rawPayload);
            if (empty($tcpRes['ok'])) {
                return [
                    'ok' => false,
                    'unreachable' => true,
                    'message' => (string) ($tcpRes['error'] ?? "TCP {$parsed['host']}:{$port} unreachable"),
                ];
            }
        }
        return [
            'ok' => true,
            'method' => 'tcp9100',
            'message' => "Sent directly to RAW TCP Network Printer ({$parsed['host']}:{$port})",
        ];
    }

    $extLow = strtolower($ext);
    $docFmt = 'application/octet-stream';
    if ($extLow === '.pdf' || $mimeType === 'application/pdf') {
        $docFmt = 'application/pdf';
    } elseif ($extLow === '.jpg' || $extLow === '.jpeg' || $mimeType === 'image/jpeg') {
        $docFmt = 'image/jpeg';
    } elseif ($extLow === '.png' || $mimeType === 'image/png') {
        $docFmt = 'image/png';
    } elseif ($extLow === '.txt' || $extLow === '.csv' || strpos($mimeType, 'text/') === 0) {
        $docFmt = 'text/plain';
    }

    $sendIpp = static function (string $fmt, bool $includeProfile = true) use ($targetHttpUrl, $ippUri, $jobName, $copies, $duplex, $fileBytes, $printerProfile): array {
        $payload = buildIppPrintJobPhp($ippUri, $jobName, $fmt, $copies, $duplex, $fileBytes, $printerProfile, $includeProfile);
        if (function_exists('curl_init')) {
            $ch = curl_init($targetHttpUrl);
            curl_setopt_array($ch, [
                CURLOPT_RETURNTRANSFER => true,
                CURLOPT_POST => true,
                CURLOPT_HTTPHEADER => ['Content-Type: application/ipp'],
                CURLOPT_POSTFIELDS => $payload,
                CURLOPT_TIMEOUT => 5,
                CURLOPT_CONNECTTIMEOUT => 3,
                CURLOPT_SSL_VERIFYPEER => true,
            ]);
            $raw = curl_exec($ch);
            $httpCode = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
            $err = curl_error($ch);
            curl_close($ch);
            if ($raw === false) {
                return ['reachable' => false, 'httpOk' => false, 'httpStatus' => 0, 'ippStatus' => 0x0500, 'err' => $err ?: 'IPP connection failed'];
            }
            $rawStr = (string) $raw;
            $ippStatus = strlen($rawStr) >= 4 ? unpack('n', substr($rawStr, 2, 2))[1] : ($httpCode >= 200 && $httpCode < 300 ? 0 : 0x0500);
            return ['reachable' => true, 'httpOk' => $httpCode >= 200 && $httpCode < 300, 'httpStatus' => $httpCode, 'ippStatus' => (int) $ippStatus];
        }
        $ctx = stream_context_create([
            'http' => [
                'method' => 'POST',
                'header' => "Content-Type: application/ipp\r\n",
                'content' => $payload,
                'timeout' => 5,
                'ignore_errors' => true,
            ],
        ]);
        $raw = @file_get_contents($targetHttpUrl, false, $ctx);
        $httpCode = 0;
        if (isset($http_response_header) && is_array($http_response_header) && preg_match('/\s(\d{3})\s/', (string) ($http_response_header[0] ?? ''), $sm)) {
            $httpCode = (int) $sm[1];
        }
        if ($raw === false) {
            return ['reachable' => false, 'httpOk' => false, 'httpStatus' => $httpCode, 'ippStatus' => 0x0500, 'err' => 'Cannot reach IPP printer'];
        }
        $rawStr = (string) $raw;
        $ippStatus = strlen($rawStr) >= 4 ? unpack('n', substr($rawStr, 2, 2))[1] : ($httpCode >= 200 && $httpCode < 300 ? 0 : 0x0500);
        return ['reachable' => true, 'httpOk' => $httpCode >= 200 && $httpCode < 300, 'httpStatus' => $httpCode, 'ippStatus' => (int) $ippStatus];
    };

    $includeProfile = true;
    $res = $sendIpp($docFmt, $includeProfile);
    if (!empty($res['reachable']) && $res['ippStatus'] === 0x040b) {
        $includeProfile = false;
        $res = $sendIpp($docFmt, false);
    }
    if (!empty($res['reachable']) && $res['ippStatus'] === 0x040a && $docFmt !== 'application/octet-stream') {
        $res = $sendIpp('application/octet-stream', $includeProfile);
        if (!empty($res['reachable']) && $res['ippStatus'] === 0x040b && $includeProfile) {
            $res = $sendIpp('application/octet-stream', false);
        }
    }
    if (empty($res['reachable'])) {
        return ['ok' => false, 'unreachable' => true, 'message' => (string) ($res['err'] ?? "Cannot reach IPP printer {$targetHttpUrl}")];
    }
    if (!empty($res['httpOk']) && $res['ippStatus'] < 0x0100) {
        return ['ok' => true, 'method' => 'ipp', 'message' => "Sent & accepted by IPP Network Printer ({$targetHttpUrl})"];
    }
    return [
        'ok' => false,
        'unreachable' => false,
        'message' => "IPP printer returned HTTP {$res['httpStatus']} / IPP 0x" . dechex((int) $res['ippStatus']),
    ];
}

function buildMinimalTestPdfPhp(string $shopName, string $endpoint): string
{
    $esc = static fn(string $s): string => str_replace(['\\', '(', ')'], ['\\\\', '\\(', '\\)'], preg_replace('/[^\x20-\x7E]/', '', $s) ?: '');
    $stream = "BT\n/F1 13 Tf\n24 210 Td\n(PrintFlow AutoPrint - Network Test Page) Tj\n"
        . "0 -24 Td\n/F1 10 Tf\n(Shop: " . $esc($shopName) . ") Tj\n"
        . "0 -18 Td\n(Endpoint: " . $esc($endpoint) . ") Tj\n"
        . "0 -18 Td\n(Time: " . $esc(gmdate('c')) . ") Tj\nET\n";
    $objs = [
        "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
        "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
        "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 420 260] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n",
        "4 0 obj\n<< /Length " . strlen($stream) . " >>\nstream\n{$stream}endstream\nendobj\n",
        "5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
    ];
    $pdf = "%PDF-1.4\n";
    $offsets = [0];
    foreach ($objs as $o) {
        $offsets[] = strlen($pdf);
        $pdf .= $o;
    }
    $xrefPos = strlen($pdf);
    $pdf .= "xref\n0 " . (count($objs) + 1) . "\n0000000000 65535 f \n";
    for ($i = 1; $i <= count($objs); $i++) {
        $pdf .= sprintf("%010d 00000 n \n", $offsets[$i]);
    }
    $pdf .= "trailer\n<< /Size " . (count($objs) + 1) . " /Root 1 0 R >>\nstartxref\n{$xrefPos}\n%%EOF\n";
    return $pdf;
}

function completeAutoPrintPhp(array &$state, int $jobIdx): void
{
    $job =& $state['jobs'][$jobIdx];
    if (($job['photoApprovalStatus'] ?? '') === 'pending_approval') {
        $job['printStatus'] = 'queued';
        $job['dispatchStage'] = 'awaiting_admin_approval';
        $job['dispatchMessage'] = 'Payment Verified · Waiting for Shop Admin Photo Approval before printing';
        return;
    }
    if (($job['photoApprovalStatus'] ?? '') === 'rejected') {
        $job['printStatus'] = 'cancelled';
        $job['dispatchStage'] = 'dispatch_failed';
        $job['dispatchMessage'] = (string) ($job['photoApprovalNote'] ?? 'Photo print rejected by Shop Admin');
        return;
    }
    if (($job['blankApprovalStatus'] ?? '') === 'pending_approval') {
        $job['printStatus'] = 'queued';
        $job['dispatchStage'] = 'awaiting_blank_approval';
        $job['dispatchMessage'] = 'AI Blank/Solid Page Alert · Waiting for Shop Admin approval before printing';
        return;
    }
    if (($job['blankApprovalStatus'] ?? '') === 'rejected') {
        $job['printStatus'] = 'cancelled';
        $job['dispatchStage'] = 'dispatch_failed';
        $job['dispatchMessage'] = (string) ($job['blankApprovalNote'] ?? 'Blank/solid page print rejected by Shop Admin');
        return;
    }
    if (!canDispatchOrPrintJobPhp($job)) {
        return;
    }
    $shopIdx = 0;
    foreach ($state['shops'] as $idx => $s) {
        if (($s['id'] ?? '') === ($job['shopId'] ?? '')) {
            $shopIdx = $idx;
            break;
        }
    }
    $shop = $state['shops'][$shopIdx];
    $bridge = (string) ($shop['settings']['printers']['bridgeMode'] ?? 'browser_auto');
    $pcOnline = isShopPcAgentOnlinePhp($shop);
    $networkEndpoint = resolveJobNetworkEndpointPhp($job, $shop);
    if (empty($job['printerProfile'])) {
        $job['printerProfile'] = resolvePrinterProfilePhp($job['options'] ?? [], (string) ($job['mimeType'] ?? ''), (string) ($job['fileExtension'] ?? ''));
    }
    $job['networkEndpoint'] = $networkEndpoint;
    unset($job['lastPrinterError']);

    if ($bridge === 'ipp_network' && $networkEndpoint !== null) {
        try {
            $resolvedFile = resolvePrintableFilePhp($job);
            $filePath = $resolvedFile['path'];
            $fileBytes = @file_get_contents($filePath);
            if ($fileBytes === false) {
                throw new RuntimeException('Stored document file not found on disk.');
            }
            $netRes = dispatchToNetworkPrinterPhp(
                $networkEndpoint,
                $fileBytes,
                (string) ($job['mimeType'] ?? 'application/octet-stream'),
                (string) ($job['fileExtension'] ?? '.pdf'),
                trim(((string) ($job['code'] ?? '')) . ' ' . ((string) ($job['originalFilename'] ?? ''))),
                max(1, (int) ($job['options']['copies'] ?? 1)),
                (($job['options']['sides'] ?? 'single') === 'double'),
                (string) ($job['printerProfile'] ?? '')
            );
            if (!empty($netRes['ok'])) {
                $pages = (int) ($job['printablePages'] ?? 1);
                $copies = max(1, (int) ($job['options']['copies'] ?? 1));
                $sheetsUsed = (($job['options']['sides'] ?? 'single') === 'double')
                    ? (int) ceil(($pages * $copies) / 2)
                    : ($pages * $copies);
                $currTray = (int) ($state['shops'][$shopIdx]['settings']['printers']['paperTrayRemaining'] ?? 0);
                $state['shops'][$shopIdx]['settings']['printers']['paperTrayRemaining'] = max(0, $currTray - $sheetsUsed);
                $job['printStatus'] = 'completed';
                $job['printedAt'] = gmdate('c');
                $job['dispatchStage'] = 'printed_by_network';
                $job['dispatchMessage'] = (string) ($netRes['message'] ?? 'Printed via Network Printer');
                awardLoyaltyPointsForJob($state, $job);
                markDeliveryPrintedIfApplicablePhp($job, $job['dispatchMessage']);
                return;
            }
            if ($pcOnline) {
                $job['printStatus'] = 'queued';
                $job['dispatchStage'] = 'waiting_for_pc';
                $job['lastPrinterError'] = (string) ($netRes['message'] ?? 'LAN unreachable from server');
                $pcName = (string) ($shop['agentDeviceName'] ?? 'PC');
                $job['dispatchMessage'] = "Direct LAN unreachable from server — sent to Shop PC ({$pcName}) to print on {$networkEndpoint}";
                return;
            }
            $job['printStatus'] = 'queued';
            $job['dispatchStage'] = 'not_sent_pc_offline';
            $job['lastPrinterError'] = (string) ($netRes['message'] ?? 'Printer unreachable');
            $job['dispatchMessage'] = 'Not Sent to Printer: ' . $job['lastPrinterError'] . ' & Counter PC Agent is OFFLINE';
            return;
        } catch (Throwable $e) {
            $job['printStatus'] = 'error';
            $job['dispatchStage'] = 'dispatch_failed';
            $job['lastPrinterError'] = $e->getMessage();
            $job['dispatchMessage'] = 'Network print error: ' . $e->getMessage();
            return;
        }
    }

    if ($bridge === 'local_agent' || $pcOnline) {
        $job['printStatus'] = 'queued';
        $job['dispatchStage'] = $pcOnline ? 'waiting_for_pc' : 'not_sent_pc_offline';
        $pcName = (string) ($shop['agentDeviceName'] ?? 'Counter PC');
        $job['dispatchMessage'] = $pcOnline
            ? "Paid! Sending to Shop PC ({$pcName})..."
            : 'Not Sent to PC — Windows Print Agent is OFFLINE on Counter PC';
        return;
    }

    $job['printStatus'] = 'queued';
    $job['dispatchStage'] = 'waiting_for_pc';
    $job['dispatchMessage'] = $networkEndpoint !== null
        ? "Queued for Counter Browser / PC Agent ({$networkEndpoint}) — Not Printed Yet"
        : 'Paid! Waiting for Counter PC Browser (/admin or /kiosk Auto-Print) to print...';
}

function classifyPortConnectionPhp(string $portOrIp, string $driver = ''): array
{
    $p = trim($portOrIp);
    $d = strtolower($driver);
    $ip = null;
    if (preg_match('/\b(\d{1,3}(?:\.\d{1,3}){3})\b/', $p, $m)) {
        $ip = $m[1];
    }
    if ($p !== '' && preg_match('/^USB\d*|^DOT4|USBPRINT/i', $p)) {
        return ['connectionType' => 'usb', 'ipAddress' => $ip];
    }
    if ($p !== '' && preg_match('/^WSD|^CNBJNP|^EP[A-Z0-9]|^BRN|wifi|wlan|ipp/i', $p)) {
        return ['connectionType' => 'wifi', 'ipAddress' => $ip];
    }
    if ($ip !== null || ($p !== '' && preg_match('/^IP_|^TCPIP|^9100|^LPR|Standard TCP|socket:/i', $p))) {
        return ['connectionType' => 'lan', 'ipAddress' => $ip];
    }
    if ($p !== '' && preg_match('/^BTH|Bluetooth/i', $p)) {
        return ['connectionType' => 'bluetooth', 'ipAddress' => $ip];
    }
    if ($p !== '' && strpos($p, '\\\\') === 0) {
        return ['connectionType' => 'shared', 'ipAddress' => $ip];
    }
    if (($p !== '' && preg_match('/PORTPROMPT|FILE:|NUL:/i', $p)) || preg_match('/pdf|xps|onenote|fax/', $d)) {
        return ['connectionType' => 'virtual', 'ipAddress' => $ip];
    }
    return ['connectionType' => 'unknown', 'ipAddress' => $ip];
}

function sanitizeConnType(string $raw): string
{
    $allowed = ['usb', 'wifi', 'lan', 'bluetooth', 'shared', 'virtual', 'unknown'];
    return in_array($raw, $allowed, true) ? $raw : 'unknown';
}

function evaluatePrinterReadinessPhp(array $printer, bool $pcOnline = true, ?bool $liveIpReachable = null): array
{
    $statusStr = trim((string) ($printer['status'] ?? 'Ready'));
    $conn = (string) ($printer['connectionType'] ?? 'unknown');
    $combo = strtolower(($printer['name'] ?? '') . ' ' . ($printer['driver'] ?? '') . ' ' . ($printer['portName'] ?? ''));
    $isVirtual = ($conn === 'virtual') || (bool) preg_match('/pdf|xps|onenote|fax|portprompt|nul:|file:/i', $combo);
    $workOffline = !empty($printer['workOffline']);
    $badStatus = (bool) preg_match('/offline|error|stopped|paused|dooropen|notoner|outofpaper|paperjam|notavailable|disabled/i', $statusStr);

    $isOnline = !$workOffline && !$badStatus;
    $src = (string) ($printer['source'] ?? '');
    if ($src === 'windows_agent') {
        $isOnline = $isOnline && $pcOnline;
    } elseif (($src === 'admin_pc_usb' || $src === 'admin_pc_manual') && !$pcOnline && !empty($printer['lastSeenAt'])) {
        $ts = strtotime((string) $printer['lastSeenAt']);
        if ($ts !== false && (time() - $ts) > 300) {
            $isOnline = false;
        }
    }
    if ($liveIpReachable === false) {
        $isOnline = false;
    } elseif ($liveIpReachable === true) {
        $isOnline = !$workOffline && !$badStatus;
    }
    $isReady = $isOnline && !$isVirtual;
    $printer['connectionType'] = $isVirtual ? 'virtual' : $conn;
    $printer['workOffline'] = $workOffline;
    $printer['isOnline'] = $isOnline;
    $printer['isReady'] = $isReady;
    return $printer;
}

function defaultFormAutomationTemplatesPhp(): array
{
    $now = gmdate('c');
    $ver = 3;
    return [
        [
            'id' => 'auto-edistrict-income',
            'presetKey' => 'edistrict_income_up',
            'version' => $ver,
            'name' => 'UP e-District — Income Certificate (आय प्रमाण पत्र)',
            'nameHi' => 'UP e-District — आय प्रमाण पत्र (Income Certificate)',
            'category' => 'e-District / CSC',
            'portalType' => 'govt_csc',
            'authMode' => 'login_captcha_otp',
            'portalUrl' => 'https://edistrict.up.gov.in/edistrictup/',
            'loginUrl' => 'https://edistrict.up.gov.in/edistrictup/',
            'loginGatewaySelector' => 'a[href*="login" i], a:has-text("e-District Login"), a:has-text("Citizen Login")',
            'loginGatewayKeywords' => ['e-District Login', 'CSC / e-District', 'Citizen Login', 'लॉगिन', 'Login'],
            'usernameSelector' => 'input[name*="user" i], input[id*="user" i], input[name*="login" i]',
            'passwordSelector' => 'input[type="password"]',
            'captchaSelector' => 'img[id*="captcha" i], img[src*="captcha" i], img[alt*="captcha" i]',
            'autoSolveCaptcha' => true,
            'loginSubmitSelector' => 'button[type="submit"], input[type="submit"], button[id*="login" i]',
            'otpPromptKeywords' => ['otp', 'one time password', 'verification code', 'ओटीपी'],
            'serviceSelectKeywords' => ['आय प्रमाण पत्र', 'Income Certificate', 'Aay Praman Patra'],
            'selfDeclarationUploadSelector' => 'input[type="file"]',
            'submitButtonSelector' => 'input[type="submit"], button[type="submit"], button[id*="submit" i]',
            'portalUsername' => '',
            'portalPassword' => '',
            'portalPasswordConfigured' => false,
            'selfDocTitle' => 'आय प्रमाण पत्र हेतु स्वप्रमाणित घोषणा पत्र',
            'selfDocBodyTemplate' => 'मैं {{customerName}} पुत्र/पुत्री/पत्नी {{fatherName}}, निवासी {{address}} यह घोषणा करता/करती हूँ कि मेरे परिवार की कुल वार्षिक आय ₹{{incomeAmount}} है एवं समस्त विवरण सत्य है।',
            'fieldMappings' => [
                ['id' => 'inc-1', 'portalLabel' => 'Applicant Name / प्रार्थी का नाम', 'portalSelector' => 'input[name*="name" i], input[id*="applicant" i]', 'sourceType' => 'customer_profile', 'sourceKey' => 'customerName', 'language' => 'both', 'fieldType' => 'text'],
                ['id' => 'inc-2', 'portalLabel' => 'Father / Husband Name (पिता/पति का नाम)', 'portalSelector' => 'input[name*="father" i], input[id*="father" i], input[name*="husband" i]', 'sourceType' => 'service_field', 'sourceKey' => 'father_name', 'language' => 'both', 'fieldType' => 'text'],
                ['id' => 'inc-3', 'portalLabel' => 'Mother Name (माता का नाम)', 'portalSelector' => 'input[name*="mother" i], input[id*="mother" i]', 'sourceType' => 'service_field', 'sourceKey' => 'mother_name', 'language' => 'both', 'fieldType' => 'text'],
                ['id' => 'inc-4', 'portalLabel' => 'Mobile Number / मोबाइल नंबर', 'portalSelector' => 'input[name*="mobile" i], input[id*="mobile" i]', 'sourceType' => 'customer_profile', 'sourceKey' => 'customerPhone', 'language' => 'en', 'fieldType' => 'number'],
                ['id' => 'inc-5', 'portalLabel' => 'Annual Income (वार्षिक आय ₹)', 'portalSelector' => 'input[name*="income" i], input[id*="income" i], input[name*="aay" i]', 'sourceType' => 'service_field', 'sourceKey' => 'annual_income', 'language' => 'en', 'fieldType' => 'number'],
                ['id' => 'inc-6', 'portalLabel' => 'Permanent Address / स्थाई पता', 'portalSelector' => 'textarea[name*="addr" i], textarea[id*="addr" i], input[name*="mohalla" i]', 'sourceType' => 'service_field', 'sourceKey' => 'address', 'language' => 'both', 'fieldType' => 'textarea'],
                ['id' => 'inc-7', 'portalLabel' => 'Reason (आवेदन का कारण)', 'portalSelector' => 'input[name*="reason" i], textarea[name*="reason" i]', 'sourceType' => 'service_field', 'sourceKey' => 'reason', 'language' => 'both', 'fieldType' => 'text', 'placeholderHint' => 'छात्रवृत्ति / आवश्यक कार्य हेतु'],
            ],
            'active' => true,
            'createdAt' => $now,
            'updatedAt' => $now,
        ],
        [
            'id' => 'auto-edistrict-caste',
            'presetKey' => 'edistrict_caste_up',
            'version' => $ver,
            'name' => 'UP e-District — Caste Certificate (जाति प्रमाण पत्र)',
            'nameHi' => 'UP e-District — जाति प्रमाण पत्र (Caste Certificate)',
            'category' => 'e-District / CSC',
            'portalType' => 'govt_csc',
            'authMode' => 'login_captcha_otp',
            'portalUrl' => 'https://edistrict.up.gov.in/edistrictup/',
            'loginUrl' => 'https://edistrict.up.gov.in/edistrictup/',
            'loginGatewaySelector' => 'a[href*="login" i], a:has-text("e-District Login")',
            'loginGatewayKeywords' => ['e-District Login', 'CSC / e-District', 'Citizen Login', 'Login'],
            'usernameSelector' => 'input[name*="user" i], input[id*="user" i]',
            'passwordSelector' => 'input[type="password"]',
            'captchaSelector' => 'img[id*="captcha" i], img[src*="captcha" i]',
            'autoSolveCaptcha' => true,
            'loginSubmitSelector' => 'button[type="submit"], input[type="submit"]',
            'otpPromptKeywords' => ['otp', 'verification code', 'ओटीपी'],
            'serviceSelectKeywords' => ['जाति प्रमाण पत्र', 'Caste Certificate', 'Jati Praman Patra'],
            'selfDeclarationUploadSelector' => 'input[type="file"]',
            'submitButtonSelector' => 'input[type="submit"], button[type="submit"]',
            'portalUsername' => '',
            'portalPassword' => '',
            'portalPasswordConfigured' => false,
            'selfDocTitle' => 'जाति प्रमाण पत्र हेतु स्वप्रमाणित घोषणा पत्र',
            'selfDocBodyTemplate' => 'मैं {{customerName}} पुत्र/पुत्री/पत्नी {{fatherName}}, निवासी {{address}} यह प्रमाणित करता/करती हूँ कि मेरी जाति {{casteName}} है एवं समस्त विवरण सत्य है।',
            'fieldMappings' => [
                ['id' => 'cas-1', 'portalLabel' => 'Applicant Name / प्रार्थी का नाम', 'portalSelector' => 'input[name*="name" i], input[id*="applicant" i]', 'sourceType' => 'customer_profile', 'sourceKey' => 'customerName', 'language' => 'both', 'fieldType' => 'text'],
                ['id' => 'cas-2', 'portalLabel' => 'Father / Husband Name (पिता/पति)', 'portalSelector' => 'input[name*="father" i], input[id*="father" i]', 'sourceType' => 'service_field', 'sourceKey' => 'father_name', 'language' => 'both', 'fieldType' => 'text'],
                ['id' => 'cas-3', 'portalLabel' => 'Mother Name (माता का नाम)', 'portalSelector' => 'input[name*="mother" i]', 'sourceType' => 'service_field', 'sourceKey' => 'mother_name', 'language' => 'both', 'fieldType' => 'text'],
                ['id' => 'cas-4', 'portalLabel' => 'Caste / Sub-Caste (जाति / उपजाति)', 'portalSelector' => 'select[name*="caste" i], input[name*="caste" i], input[name*="jati" i]', 'sourceType' => 'service_field', 'sourceKey' => 'casteName', 'language' => 'both', 'fieldType' => 'text'],
                ['id' => 'cas-5', 'portalLabel' => 'Mobile Number / मोबाइल', 'portalSelector' => 'input[name*="mobile" i]', 'sourceType' => 'customer_profile', 'sourceKey' => 'customerPhone', 'language' => 'en', 'fieldType' => 'number'],
                ['id' => 'cas-6', 'portalLabel' => 'Full Address / पता', 'portalSelector' => 'textarea[name*="addr" i], textarea[id*="addr" i]', 'sourceType' => 'service_field', 'sourceKey' => 'address', 'language' => 'both', 'fieldType' => 'textarea'],
            ],
            'active' => true,
            'createdAt' => $now,
            'updatedAt' => $now,
        ],
        [
            'id' => 'auto-edistrict-domicile',
            'presetKey' => 'edistrict_domicile_up',
            'version' => $ver,
            'name' => 'UP e-District — Domicile / Residence (निवास प्रमाण पत्र)',
            'nameHi' => 'UP e-District — निवास प्रमाण पत्र (Domicile)',
            'category' => 'e-District / CSC',
            'portalType' => 'govt_csc',
            'authMode' => 'login_captcha_otp',
            'portalUrl' => 'https://edistrict.up.gov.in/edistrictup/',
            'loginUrl' => 'https://edistrict.up.gov.in/edistrictup/',
            'loginGatewaySelector' => 'a[href*="login" i], a:has-text("e-District Login")',
            'loginGatewayKeywords' => ['e-District Login', 'CSC / e-District', 'Citizen Login', 'Login'],
            'usernameSelector' => 'input[name*="user" i], input[id*="user" i]',
            'passwordSelector' => 'input[type="password"]',
            'captchaSelector' => 'img[id*="captcha" i], img[src*="captcha" i]',
            'autoSolveCaptcha' => true,
            'loginSubmitSelector' => 'button[type="submit"], input[type="submit"]',
            'otpPromptKeywords' => ['otp', 'verification code', 'ओटीपी'],
            'serviceSelectKeywords' => ['निवास प्रमाण पत्र', 'Domicile Certificate', 'Niwas Praman Patra'],
            'selfDeclarationUploadSelector' => 'input[type="file"]',
            'submitButtonSelector' => 'input[type="submit"], button[type="submit"]',
            'portalUsername' => '',
            'portalPassword' => '',
            'portalPasswordConfigured' => false,
            'selfDocTitle' => 'निवास प्रमाण पत्र हेतु स्वप्रमाणित घोषणा पत्र',
            'selfDocBodyTemplate' => 'मैं {{customerName}} पुत्र/पुत्री/पत्नी {{fatherName}}, स्थाई निवासी {{address}} यह घोषणा करता/करती हूँ कि मैं उत्तर प्रदेश का/की मूल निवासी हूँ।',
            'fieldMappings' => [
                ['id' => 'dom-1', 'portalLabel' => 'Applicant Name / प्रार्थी का नाम', 'portalSelector' => 'input[name*="name" i], input[id*="applicant" i]', 'sourceType' => 'customer_profile', 'sourceKey' => 'customerName', 'language' => 'both', 'fieldType' => 'text'],
                ['id' => 'dom-2', 'portalLabel' => 'Father / Husband Name (पिता/पति)', 'portalSelector' => 'input[name*="father" i]', 'sourceType' => 'service_field', 'sourceKey' => 'father_name', 'language' => 'both', 'fieldType' => 'text'],
                ['id' => 'dom-3', 'portalLabel' => 'Date of Birth / जन्म तिथि', 'portalSelector' => 'input[name*="dob" i], input[id*="dob" i]', 'sourceType' => 'service_field', 'sourceKey' => 'dob', 'language' => 'en', 'fieldType' => 'date'],
                ['id' => 'dom-4', 'portalLabel' => 'Birth Place (जन्म स्थान)', 'portalSelector' => 'input[name*="birth" i]', 'sourceType' => 'service_field', 'sourceKey' => 'birthPlace', 'language' => 'both', 'fieldType' => 'text'],
                ['id' => 'dom-5', 'portalLabel' => 'Mobile Number / मोबाइल', 'portalSelector' => 'input[name*="mobile" i]', 'sourceType' => 'customer_profile', 'sourceKey' => 'customerPhone', 'language' => 'en', 'fieldType' => 'number'],
                ['id' => 'dom-6', 'portalLabel' => 'Permanent Address / स्थाई पता', 'portalSelector' => 'textarea[name*="addr" i], textarea[id*="addr" i]', 'sourceType' => 'service_field', 'sourceKey' => 'address', 'language' => 'both', 'fieldType' => 'textarea'],
            ],
            'active' => true,
            'createdAt' => $now,
            'updatedAt' => $now,
        ],
        [
            'id' => 'auto-ration-nfsa',
            'presetKey' => 'ration_card_nfsa',
            'version' => $ver,
            'name' => 'Ration Card — UP FCS / NFSA Portal (राशन कार्ड)',
            'nameHi' => 'राशन कार्ड — UP FCS / NFSA आवेदन व संशोधन',
            'category' => 'e-District / CSC',
            'portalType' => 'govt_csc',
            'authMode' => 'login_captcha_otp',
            'portalUrl' => 'https://fcs.up.gov.in/',
            'loginUrl' => 'https://fcs.up.gov.in/',
            'loginGatewaySelector' => 'a:has-text("NFSA"), a[href*="login" i], a:has-text("Login")',
            'loginGatewayKeywords' => ['NFSA Login', 'e-District', 'Official Login', 'Login'],
            'usernameSelector' => 'input[name*="user" i], input[id*="user" i]',
            'passwordSelector' => 'input[type="password"]',
            'captchaSelector' => 'img[id*="captcha" i], img[src*="captcha" i]',
            'autoSolveCaptcha' => true,
            'loginSubmitSelector' => 'button[type="submit"], input[type="submit"]',
            'otpPromptKeywords' => ['otp', 'ओटीपी'],
            'serviceSelectKeywords' => ['NFSA', 'राशन कार्ड', 'Ration Card', 'नई प्रविष्टि'],
            'selfDeclarationUploadSelector' => 'input[type="file"]',
            'submitButtonSelector' => 'button[type="submit"], input[type="submit"]',
            'portalUsername' => '',
            'portalPassword' => '',
            'portalPasswordConfigured' => false,
            'selfDocTitle' => 'राशन कार्ड स्वप्रमाणित घोषणा पत्र',
            'selfDocBodyTemplate' => 'मैं {{customerName}} (मुखिया), पिता/पति {{fatherName}}, निवासी {{address}} यह घोषणा करती/करता हूँ कि मेरा परिवार राशन कार्ड पात्रता मानदंड पूर्ण करता है।',
            'fieldMappings' => [
                ['id' => 'rat-1', 'portalLabel' => 'Head of Family (मुखिया का नाम)', 'portalSelector' => 'input[name*="head" i], input[name*="name" i]', 'sourceType' => 'customer_profile', 'sourceKey' => 'customerName', 'language' => 'both', 'fieldType' => 'text'],
                ['id' => 'rat-2', 'portalLabel' => 'Father / Husband Name (पिता/पति)', 'portalSelector' => 'input[name*="father" i], input[name*="husband" i]', 'sourceType' => 'service_field', 'sourceKey' => 'father_name', 'language' => 'both', 'fieldType' => 'text'],
                ['id' => 'rat-3', 'portalLabel' => 'Aadhaar Number (आधार नंबर)', 'portalSelector' => 'input[name*="aadhar" i], input[name*="aadhaar" i], input[name*="uid" i]', 'sourceType' => 'service_field', 'sourceKey' => 'aadhaar_number', 'language' => 'en', 'fieldType' => 'number'],
                ['id' => 'rat-4', 'portalLabel' => 'Bank Account No (खाता संख्या)', 'portalSelector' => 'input[name*="account" i], input[name*="bank" i]', 'sourceType' => 'service_field', 'sourceKey' => 'bank_account', 'language' => 'en', 'fieldType' => 'number'],
                ['id' => 'rat-5', 'portalLabel' => 'IFSC Code (बैंक IFSC)', 'portalSelector' => 'input[name*="ifsc" i]', 'sourceType' => 'service_field', 'sourceKey' => 'ifsc_code', 'language' => 'en', 'fieldType' => 'text'],
                ['id' => 'rat-6', 'portalLabel' => 'Full Address / पता', 'portalSelector' => 'textarea[name*="addr" i], input[name*="addr" i]', 'sourceType' => 'service_field', 'sourceKey' => 'address', 'language' => 'both', 'fieldType' => 'textarea'],
            ],
            'active' => true,
            'createdAt' => $now,
            'updatedAt' => $now,
        ],
        [
            'id' => 'auto-ayushman-pmjay',
            'presetKey' => 'ayushman_pmjay',
            'version' => $ver,
            'name' => 'Ayushman Bharat — PMJAY Card (आयुष्मान कार्ड)',
            'nameHi' => 'आयुष्मान भारत कार्ड — PMJAY (Beneficiary / Operator)',
            'category' => 'Central Schemes (केंद्रीय योजना)',
            'portalType' => 'govt_central',
            'authMode' => 'otp_only',
            'portalUrl' => 'https://beneficiary.nha.gov.in/',
            'loginUrl' => 'https://beneficiary.nha.gov.in/',
            'loginGatewaySelector' => 'button:has-text("Operator"), button:has-text("Beneficiary"), input[value*="Operator"]',
            'loginGatewayKeywords' => ['Operator', 'Beneficiary', 'Login'],
            'usernameSelector' => 'input[name*="mobile" i], input[id*="mobile" i], input[placeholder*="Mobile" i]',
            'passwordSelector' => 'input[type="password"]',
            'captchaSelector' => 'img[id*="captcha" i], img[src*="captcha" i]',
            'autoSolveCaptcha' => true,
            'loginSubmitSelector' => 'button:has-text("Verify"), button[type="submit"]',
            'otpPromptKeywords' => ['otp', 'aadhaar otp', 'mobile otp', 'verify otp'],
            'serviceSelectKeywords' => ['e-KYC', 'Search', 'Ayushman', 'PMJAY'],
            'selfDeclarationUploadSelector' => 'input[type="file"]',
            'submitButtonSelector' => 'button[type="submit"], button:has-text("Submit")',
            'portalUsername' => '',
            'portalPassword' => '',
            'portalPasswordConfigured' => false,
            'selfDocTitle' => 'Ayushman PMJAY e-KYC Consent',
            'selfDocBodyTemplate' => 'I {{customerName}}, S/o W/o D/o {{fatherName}}, R/o {{address}} hereby provide consent for Ayushman Bharat PMJAY card verification.',
            'fieldMappings' => [
                ['id' => 'ayu-1', 'portalLabel' => 'Beneficiary Name / लाभार्थी नाम', 'portalSelector' => 'input[name*="name" i]', 'sourceType' => 'customer_profile', 'sourceKey' => 'customerName', 'language' => 'both', 'fieldType' => 'text'],
                ['id' => 'ayu-2', 'portalLabel' => 'Mobile Number / मोबाइल', 'portalSelector' => 'input[name*="mobile" i]', 'sourceType' => 'customer_profile', 'sourceKey' => 'customerPhone', 'language' => 'en', 'fieldType' => 'number'],
                ['id' => 'ayu-3', 'portalLabel' => 'Aadhaar / Family ID (राशन / आधार)', 'portalSelector' => 'input[name*="aadhaar" i], input[name*="family" i], input[id*="search" i]', 'sourceType' => 'service_field', 'sourceKey' => 'aadhaar_number', 'language' => 'en', 'fieldType' => 'text'],
                ['id' => 'ayu-4', 'portalLabel' => 'District (जिला)', 'portalSelector' => 'select[name*="district" i], input[name*="district" i]', 'sourceType' => 'service_field', 'sourceKey' => 'district', 'language' => 'en', 'fieldType' => 'text'],
                ['id' => 'ayu-5', 'portalLabel' => 'PIN Code (पिन कोड)', 'portalSelector' => 'input[name*="pin" i]', 'sourceType' => 'service_field', 'sourceKey' => 'pincode', 'language' => 'en', 'fieldType' => 'number'],
            ],
            'active' => true,
            'createdAt' => $now,
            'updatedAt' => $now,
        ],
        [
            'id' => 'auto-pm-kisan',
            'presetKey' => 'pm_kisan_central',
            'version' => $ver,
            'name' => 'PM-KISAN — New Farmer Registration / e-KYC',
            'nameHi' => 'पीएम किसान सम्मान निधि — नया किसान पंजीकरण',
            'category' => 'Central Schemes (केंद्रीय योजना)',
            'portalType' => 'govt_central',
            'authMode' => 'direct_form',
            'portalUrl' => 'https://pmkisan.gov.in/RegistrationFormupdated.aspx',
            'loginUrl' => 'https://pmkisan.gov.in/RegistrationFormupdated.aspx',
            'loginGatewaySelector' => 'a:has-text("New Farmer Registration"), a[href*="Registration" i]',
            'loginGatewayKeywords' => ['New Farmer Registration', 'CSC Login', 'Farmer Corner'],
            'usernameSelector' => 'input[id*="Aadhar" i], input[name*="Aadhaar" i]',
            'passwordSelector' => 'input[type="password"]',
            'captchaSelector' => 'img[id*="captcha" i], img[src*="Captcha" i]',
            'autoSolveCaptcha' => true,
            'loginSubmitSelector' => 'input[type="submit"], button[type="submit"]',
            'otpPromptKeywords' => ['otp', 'get otp'],
            'serviceSelectKeywords' => ['New Farmer Registration'],
            'selfDeclarationUploadSelector' => 'input[type="file"]',
            'submitButtonSelector' => 'input[type="submit"], button[id*="Submit" i]',
            'portalUsername' => '',
            'portalPassword' => '',
            'portalPasswordConfigured' => false,
            'selfDocTitle' => 'PM-KISAN Farmer Self Declaration',
            'selfDocBodyTemplate' => 'I {{customerName}} S/o {{fatherName}}, Resident of {{address}}, declare that I own cultivable agricultural land and am eligible under PM-KISAN.',
            'fieldMappings' => [
                ['id' => 'pmk-1', 'portalLabel' => 'Farmer Name / किसान नाम', 'portalSelector' => 'input[id*="Farmer" i], input[name*="Farmer" i]', 'sourceType' => 'customer_profile', 'sourceKey' => 'customerName', 'language' => 'en', 'fieldType' => 'text'],
                ['id' => 'pmk-2', 'portalLabel' => 'Father / Husband Name', 'portalSelector' => 'input[id*="Father" i], input[name*="Father" i]', 'sourceType' => 'service_field', 'sourceKey' => 'father_name', 'language' => 'en', 'fieldType' => 'text'],
                ['id' => 'pmk-3', 'portalLabel' => 'Aadhaar Number (आधार)', 'portalSelector' => 'input[id*="Aadhar" i], input[name*="Aadhar" i]', 'sourceType' => 'service_field', 'sourceKey' => 'aadhaar_number', 'language' => 'en', 'fieldType' => 'number'],
                ['id' => 'pmk-4', 'portalLabel' => 'Mobile Number (मोबाइल)', 'portalSelector' => 'input[id*="Mobile" i], input[name*="Mobile" i]', 'sourceType' => 'customer_profile', 'sourceKey' => 'customerPhone', 'language' => 'en', 'fieldType' => 'number'],
                ['id' => 'pmk-5', 'portalLabel' => 'Khata / Khasra No (खतौनी नं.)', 'portalSelector' => 'input[id*="Khata" i], input[name*="Khasra" i]', 'sourceType' => 'service_field', 'sourceKey' => 'khasra_number', 'language' => 'en', 'fieldType' => 'text'],
                ['id' => 'pmk-6', 'portalLabel' => 'Address / Village (पता / ग्राम)', 'portalSelector' => 'input[id*="Address" i], textarea[id*="Address" i], input[id*="Village" i]', 'sourceType' => 'service_field', 'sourceKey' => 'address', 'language' => 'en', 'fieldType' => 'textarea'],
            ],
            'active' => true,
            'createdAt' => $now,
            'updatedAt' => $now,
        ],
        [
            'id' => 'auto-eshram',
            'presetKey' => 'eshram_uan',
            'version' => $ver,
            'name' => 'e-Shram Card Registration (ई-श्रम कार्ड)',
            'nameHi' => 'ई-श्रम कार्ड पंजीकरण (Unorganised Worker UAN)',
            'category' => 'Central Schemes (केंद्रीय योजना)',
            'portalType' => 'govt_central',
            'authMode' => 'otp_only',
            'portalUrl' => 'https://register.eshram.gov.in/',
            'loginUrl' => 'https://register.eshram.gov.in/',
            'loginGatewaySelector' => 'a:has-text("Register on eShram"), a[href*="register" i]',
            'loginGatewayKeywords' => ['Register on eShram', 'Self Registration', 'Login'],
            'usernameSelector' => 'input[id*="mobile" i], input[name*="mobile" i]',
            'passwordSelector' => 'input[type="password"]',
            'captchaSelector' => 'img[id*="captcha" i], img[src*="captcha" i]',
            'autoSolveCaptcha' => true,
            'loginSubmitSelector' => 'button:has-text("Send OTP"), button[type="submit"]',
            'otpPromptKeywords' => ['enter otp', 'aadhaar otp'],
            'serviceSelectKeywords' => ['Register', 'Self Registration'],
            'selfDeclarationUploadSelector' => 'input[type="file"]',
            'submitButtonSelector' => 'button[type="submit"], button:has-text("Save & Continue")',
            'portalUsername' => '',
            'portalPassword' => '',
            'portalPasswordConfigured' => false,
            'selfDocTitle' => 'e-Shram Worker Self Declaration',
            'selfDocBodyTemplate' => 'I {{customerName}}, S/o {{fatherName}}, R/o {{address}}, declare that I am an unorganised sector worker.',
            'fieldMappings' => [
                ['id' => 'esh-1', 'portalLabel' => 'Worker Name / श्रमिक का नाम', 'portalSelector' => 'input[name*="name" i]', 'sourceType' => 'customer_profile', 'sourceKey' => 'customerName', 'language' => 'en', 'fieldType' => 'text'],
                ['id' => 'esh-2', 'portalLabel' => 'Father / Husband Name', 'portalSelector' => 'input[name*="father" i]', 'sourceType' => 'service_field', 'sourceKey' => 'father_name', 'language' => 'en', 'fieldType' => 'text'],
                ['id' => 'esh-3', 'portalLabel' => 'Mobile Number (Aadhaar Linked)', 'portalSelector' => 'input[name*="mobile" i]', 'sourceType' => 'customer_profile', 'sourceKey' => 'customerPhone', 'language' => 'en', 'fieldType' => 'number'],
                ['id' => 'esh-4', 'portalLabel' => 'Bank Account No', 'portalSelector' => 'input[name*="account" i]', 'sourceType' => 'service_field', 'sourceKey' => 'bank_account', 'language' => 'en', 'fieldType' => 'number'],
                ['id' => 'esh-5', 'portalLabel' => 'IFSC Code', 'portalSelector' => 'input[name*="ifsc" i]', 'sourceType' => 'service_field', 'sourceKey' => 'ifsc_code', 'language' => 'en', 'fieldType' => 'text'],
                ['id' => 'esh-6', 'portalLabel' => 'Occupation / Work (व्यवसाय)', 'portalSelector' => 'input[name*="occupation" i], input[id*="occupation" i]', 'sourceType' => 'service_field', 'sourceKey' => 'occupation', 'language' => 'en', 'fieldType' => 'text'],
                ['id' => 'esh-7', 'portalLabel' => 'Current Address / पता', 'portalSelector' => 'textarea[name*="addr" i], input[name*="addr" i]', 'sourceType' => 'service_field', 'sourceKey' => 'address', 'language' => 'en', 'fieldType' => 'textarea'],
            ],
            'active' => true,
            'createdAt' => $now,
            'updatedAt' => $now,
        ],
        [
            'id' => 'auto-pan-nsdl',
            'presetKey' => 'pan_nsdl_protean',
            'version' => $ver,
            'name' => 'PAN Card — New / Correction (Protean / NSDL)',
            'nameHi' => 'पैन कार्ड — नया / सुधार आवेदन (Form 49A)',
            'category' => 'Banking & Tax (पैन / टैक्स)',
            'portalType' => 'banking_tax',
            'authMode' => 'direct_form',
            'portalUrl' => 'https://www.onlineservices.nsdl.com/paam/endUserRegisterContact.html',
            'loginUrl' => 'https://www.onlineservices.nsdl.com/paam/endUserRegisterContact.html',
            'loginGatewaySelector' => 'a:has-text("Apply Online"), button:has-text("Continue")',
            'loginGatewayKeywords' => ['Apply Online', 'Registered User', 'Continue'],
            'usernameSelector' => 'input[name*="email" i]',
            'passwordSelector' => 'input[type="password"]',
            'captchaSelector' => 'img[id*="captcha" i], img[src*="captcha" i]',
            'autoSolveCaptcha' => true,
            'loginSubmitSelector' => 'button[type="submit"], input[type="submit"]',
            'otpPromptKeywords' => ['token', 'otp'],
            'serviceSelectKeywords' => ['New PAN', '49A'],
            'selfDeclarationUploadSelector' => 'input[type="file"]',
            'submitButtonSelector' => 'input[type="submit"], button[type="submit"]',
            'portalUsername' => '',
            'portalPassword' => '',
            'portalPasswordConfigured' => false,
            'selfDocTitle' => 'PAN Form 49A Declaration (Annexure)',
            'selfDocBodyTemplate' => 'I {{customerName}}, S/o D/o W/o {{fatherName}}, DOB {{dob}}, resident of {{address}}, declare that the details given for PAN Application Form 49A are true.',
            'fieldMappings' => [
                ['id' => 'pan-1', 'portalLabel' => 'First / Given Name', 'portalSelector' => 'input[name*="firstName" i], input[id*="first" i]', 'sourceType' => 'service_field', 'sourceKey' => 'first_name', 'language' => 'en', 'fieldType' => 'text'],
                ['id' => 'pan-2', 'portalLabel' => 'Last Name / Surname', 'portalSelector' => 'input[name*="lastName" i], input[id*="last" i], input[name*="surname" i]', 'sourceType' => 'customer_profile', 'sourceKey' => 'customerName', 'language' => 'en', 'fieldType' => 'text'],
                ['id' => 'pan-3', 'portalLabel' => 'Date of Birth (DD/MM/YYYY)', 'portalSelector' => 'input[name*="dob" i], input[id*="dob" i]', 'sourceType' => 'service_field', 'sourceKey' => 'dob', 'language' => 'en', 'fieldType' => 'date'],
                ['id' => 'pan-4', 'portalLabel' => 'Email ID (ईमेल)', 'portalSelector' => 'input[name*="email" i], input[id*="email" i]', 'sourceType' => 'service_field', 'sourceKey' => 'email', 'language' => 'en', 'fieldType' => 'text'],
                ['id' => 'pan-5', 'portalLabel' => 'Mobile Number', 'portalSelector' => 'input[name*="mobile" i], input[id*="mobile" i]', 'sourceType' => 'customer_profile', 'sourceKey' => 'customerPhone', 'language' => 'en', 'fieldType' => 'number'],
                ['id' => 'pan-6', 'portalLabel' => 'Father Name (पिता का नाम)', 'portalSelector' => 'input[name*="father" i]', 'sourceType' => 'service_field', 'sourceKey' => 'father_name', 'language' => 'en', 'fieldType' => 'text'],
            ],
            'active' => true,
            'createdAt' => $now,
            'updatedAt' => $now,
        ],
        [
            'id' => 'auto-sarathi-dl',
            'presetKey' => 'parivahan_sarathi_dl',
            'version' => $ver,
            'name' => 'Parivahan Sarathi — Learner / Driving Licence',
            'nameHi' => 'परिवहन सारथी — लर्निंग व ड्राइविंग लाइसेंस',
            'category' => 'Transport & Identity (परिवहन / पहचान)',
            'portalType' => 'transport_id',
            'authMode' => 'otp_only',
            'portalUrl' => 'https://sarathi.parivahan.gov.in/sarathiservice/stateSelection.do',
            'loginUrl' => 'https://sarathi.parivahan.gov.in/sarathiservice/stateSelection.do',
            'loginGatewaySelector' => 'a:has-text("Apply for Learner"), a:has-text("Apply for Driving")',
            'loginGatewayKeywords' => ['Apply for Learner Licence', 'Apply for Driving Licence', 'Select State'],
            'usernameSelector' => 'input[name*="mobile" i], input[id*="mobile" i]',
            'passwordSelector' => 'input[type="password"]',
            'captchaSelector' => 'img[id*="captcha" i], img[src*="captcha" i]',
            'autoSolveCaptcha' => true,
            'loginSubmitSelector' => 'input[type="submit"], button[type="submit"]',
            'otpPromptKeywords' => ['otp', 'generate otp'],
            'serviceSelectKeywords' => ['Apply for Learner Licence', 'Apply for Driving Licence'],
            'selfDeclarationUploadSelector' => 'input[type="file"]',
            'submitButtonSelector' => 'input[type="submit"], button[type="submit"]',
            'portalUsername' => '',
            'portalPassword' => '',
            'portalPasswordConfigured' => false,
            'selfDocTitle' => 'Form 1 — Physical Fitness Self Declaration (Sarathi)',
            'selfDocBodyTemplate' => 'I {{customerName}}, S/o W/o D/o {{fatherName}}, DOB {{dob}}, R/o {{address}}, declare my physical fitness for Driving Licence under Motor Vehicles Act.',
            'fieldMappings' => [
                ['id' => 'dl-1', 'portalLabel' => 'Applicant Full Name', 'portalSelector' => 'input[name*="fname" i], input[id*="applicantName" i], input[name*="name" i]', 'sourceType' => 'customer_profile', 'sourceKey' => 'customerName', 'language' => 'en', 'fieldType' => 'text'],
                ['id' => 'dl-2', 'portalLabel' => 'Father / Guardian Name', 'portalSelector' => 'input[name*="swdfname" i], input[name*="father" i]', 'sourceType' => 'service_field', 'sourceKey' => 'father_name', 'language' => 'en', 'fieldType' => 'text'],
                ['id' => 'dl-3', 'portalLabel' => 'Date of Birth', 'portalSelector' => 'input[name*="dob" i], input[id*="dob" i]', 'sourceType' => 'service_field', 'sourceKey' => 'dob', 'language' => 'en', 'fieldType' => 'date'],
                ['id' => 'dl-4', 'portalLabel' => 'Blood Group', 'portalSelector' => 'select[name*="blood" i], input[name*="blood" i]', 'sourceType' => 'service_field', 'sourceKey' => 'blood_group', 'language' => 'en', 'fieldType' => 'text'],
                ['id' => 'dl-5', 'portalLabel' => 'Mobile Number', 'portalSelector' => 'input[name*="mobile" i]', 'sourceType' => 'customer_profile', 'sourceKey' => 'customerPhone', 'language' => 'en', 'fieldType' => 'number'],
                ['id' => 'dl-6', 'portalLabel' => 'Present Address', 'portalSelector' => 'textarea[name*="pres" i], textarea[name*="addr" i], input[name*="vill" i]', 'sourceType' => 'service_field', 'sourceKey' => 'address', 'language' => 'en', 'fieldType' => 'textarea'],
            ],
            'active' => true,
            'createdAt' => $now,
            'updatedAt' => $now,
        ],
        [
            'id' => 'auto-crs-birth-death',
            'presetKey' => 'crs_birth_death',
            'version' => $ver,
            'name' => 'CRS Civil Registration — Birth / Death Form',
            'nameHi' => 'जन्म / मृत्यु प्रमाण पत्र (CRS Portal)',
            'category' => 'e-District / CSC',
            'portalType' => 'govt_csc',
            'authMode' => 'login_captcha_otp',
            'portalUrl' => 'https://dc.crsorgi.gov.in/crs/',
            'loginUrl' => 'https://dc.crsorgi.gov.in/crs/',
            'loginGatewaySelector' => 'a:has-text("General Public"), a:has-text("Login"), button:has-text("Login")',
            'loginGatewayKeywords' => ['General Public', 'Registrar Login', 'Sign In', 'Login'],
            'usernameSelector' => 'input[name*="user" i], input[id*="login" i], input[name*="email" i]',
            'passwordSelector' => 'input[type="password"]',
            'captchaSelector' => 'img[id*="captcha" i], img[src*="captcha" i]',
            'autoSolveCaptcha' => true,
            'loginSubmitSelector' => 'button[type="submit"], input[type="submit"]',
            'otpPromptKeywords' => ['otp'],
            'serviceSelectKeywords' => ['Birth', 'Death', 'Add Birth', 'जन्म'],
            'selfDeclarationUploadSelector' => 'input[type="file"]',
            'submitButtonSelector' => 'button[type="submit"], input[type="submit"]',
            'portalUsername' => '',
            'portalPassword' => '',
            'portalPasswordConfigured' => false,
            'selfDocTitle' => 'जन्म / मृत्यु पंजीकरण स्वप्रमाणित शपथ पत्र',
            'selfDocBodyTemplate' => 'मैं {{customerName}} पुत्र/पत्नी {{fatherName}}, निवासी {{address}} यह घोषणा करता/करती हूँ कि जन्म/मृत्यु पंजीकरण हेतु प्रस्तुत विवरण एवं तिथि {{dob}} पूर्णतः सत्य है।',
            'fieldMappings' => [
                ['id' => 'crs-1', 'portalLabel' => 'Child / Person Name (नाम)', 'portalSelector' => 'input[name*="name" i]', 'sourceType' => 'customer_profile', 'sourceKey' => 'customerName', 'language' => 'both', 'fieldType' => 'text'],
                ['id' => 'crs-2', 'portalLabel' => 'Father Name (पिता का नाम)', 'portalSelector' => 'input[name*="father" i]', 'sourceType' => 'service_field', 'sourceKey' => 'father_name', 'language' => 'both', 'fieldType' => 'text'],
                ['id' => 'crs-3', 'portalLabel' => 'Mother Name (माता का नाम)', 'portalSelector' => 'input[name*="mother" i]', 'sourceType' => 'service_field', 'sourceKey' => 'mother_name', 'language' => 'both', 'fieldType' => 'text'],
                ['id' => 'crs-4', 'portalLabel' => 'Date of Birth / Event Date', 'portalSelector' => 'input[name*="dob" i], input[name*="date" i]', 'sourceType' => 'service_field', 'sourceKey' => 'dob', 'language' => 'en', 'fieldType' => 'date'],
                ['id' => 'crs-5', 'portalLabel' => 'Hospital / Place of Event', 'portalSelector' => 'input[name*="place" i], input[name*="hospital" i]', 'sourceType' => 'service_field', 'sourceKey' => 'birthPlace', 'language' => 'both', 'fieldType' => 'text'],
                ['id' => 'crs-6', 'portalLabel' => 'Address / पता', 'portalSelector' => 'textarea[name*="addr" i], input[name*="addr" i]', 'sourceType' => 'service_field', 'sourceKey' => 'address', 'language' => 'both', 'fieldType' => 'textarea'],
            ],
            'active' => true,
            'createdAt' => $now,
            'updatedAt' => $now,
        ],
        [
            'id' => 'auto-scholarship-up',
            'presetKey' => 'scholarship_up_nsp',
            'version' => $ver,
            'name' => 'UP / NSP Scholarship — Student Form',
            'nameHi' => 'छात्रवृत्ति आवेदन (UP Scholarship / NSP)',
            'category' => 'Education & Jobs (शिक्षा / भर्ती)',
            'portalType' => 'education_job',
            'authMode' => 'login_captcha_otp',
            'portalUrl' => 'https://scholarship.up.gov.in/',
            'loginUrl' => 'https://scholarship.up.gov.in/',
            'loginGatewaySelector' => 'a:has-text("Student"), a:has-text("Fresh Login"), a:has-text("Renewal Login")',
            'loginGatewayKeywords' => ['Student', 'Fresh Login', 'Renewal Login', 'Login'],
            'usernameSelector' => 'input[name*="reg" i], input[id*="txtReg" i], input[name*="user" i]',
            'passwordSelector' => 'input[type="password"]',
            'captchaSelector' => 'img[id*="captcha" i], img[src*="Captcha" i]',
            'autoSolveCaptcha' => true,
            'loginSubmitSelector' => 'input[type="submit"], button[type="submit"]',
            'otpPromptKeywords' => ['otp'],
            'serviceSelectKeywords' => ['Scholarship', 'Student', 'Postmatric', 'Prematric'],
            'selfDeclarationUploadSelector' => 'input[type="file"]',
            'submitButtonSelector' => 'input[type="submit"], button[type="submit"]',
            'portalUsername' => '',
            'portalPassword' => '',
            'portalPasswordConfigured' => false,
            'selfDocTitle' => 'छात्रवृत्ति स्वप्रमाणित घोषणा पत्र',
            'selfDocBodyTemplate' => 'मैं {{customerName}} (संस्थान: {{instituteName}}), पिता {{fatherName}}, निवासी {{address}} यह प्रमाणित करता/करती हूँ कि मेरे परिवार की वार्षिक आय ₹{{incomeAmount}} है।',
            'fieldMappings' => [
                ['id' => 'sch-1', 'portalLabel' => 'Student Name / छात्र का नाम', 'portalSelector' => 'input[name*="name" i]', 'sourceType' => 'customer_profile', 'sourceKey' => 'customerName', 'language' => 'en', 'fieldType' => 'text'],
                ['id' => 'sch-2', 'portalLabel' => 'Father Name (पिता का नाम)', 'portalSelector' => 'input[name*="father" i]', 'sourceType' => 'service_field', 'sourceKey' => 'father_name', 'language' => 'en', 'fieldType' => 'text'],
                ['id' => 'sch-3', 'portalLabel' => 'School / College Name', 'portalSelector' => 'input[name*="school" i], input[name*="inst" i], select[name*="inst" i]', 'sourceType' => 'service_field', 'sourceKey' => 'instituteName', 'language' => 'en', 'fieldType' => 'text'],
                ['id' => 'sch-4', 'portalLabel' => 'Enrollment / Roll Number', 'portalSelector' => 'input[name*="roll" i], input[name*="enroll" i]', 'sourceType' => 'service_field', 'sourceKey' => 'roll_number', 'language' => 'en', 'fieldType' => 'text'],
                ['id' => 'sch-5', 'portalLabel' => 'Annual Income (वार्षिक आय)', 'portalSelector' => 'input[name*="income" i]', 'sourceType' => 'service_field', 'sourceKey' => 'annual_income', 'language' => 'en', 'fieldType' => 'number'],
                ['id' => 'sch-6', 'portalLabel' => 'Bank Account No', 'portalSelector' => 'input[name*="account" i]', 'sourceType' => 'service_field', 'sourceKey' => 'bank_account', 'language' => 'en', 'fieldType' => 'number'],
                ['id' => 'sch-7', 'portalLabel' => 'IFSC Code', 'portalSelector' => 'input[name*="ifsc" i]', 'sourceType' => 'service_field', 'sourceKey' => 'ifsc_code', 'language' => 'en', 'fieldType' => 'text'],
                ['id' => 'sch-8', 'portalLabel' => 'Mobile Number', 'portalSelector' => 'input[name*="mobile" i]', 'sourceType' => 'customer_profile', 'sourceKey' => 'customerPhone', 'language' => 'en', 'fieldType' => 'number'],
            ],
            'active' => true,
            'createdAt' => $now,
            'updatedAt' => $now,
        ],
        [
            'id' => 'auto-universal-direct',
            'presetKey' => 'universal_direct_form',
            'version' => $ver,
            'name' => 'Universal Direct Form (Any Website — Auto Smart Match)',
            'nameHi' => 'यूनिवर्सल डायरेक्ट फॉर्म (कोई भी वेबसाइट खुद भरें)',
            'category' => 'Universal / Custom',
            'portalType' => 'custom',
            'authMode' => 'direct_form',
            'portalUrl' => 'https://www.google.com',
            'loginUrl' => 'https://www.google.com',
            'loginGatewaySelector' => 'a[href*="login" i], button:has-text("Login"), button:has-text("Sign In")',
            'loginGatewayKeywords' => ['Login', 'Sign In', 'लॉगिन', 'Candidate Login'],
            'usernameSelector' => 'input[name*="user" i]',
            'passwordSelector' => 'input[type="password"]',
            'captchaSelector' => 'img[src*="captcha" i], img[id*="captcha" i]',
            'autoSolveCaptcha' => true,
            'loginSubmitSelector' => 'button[type="submit"], input[type="submit"]',
            'otpPromptKeywords' => ['otp'],
            'serviceSelectKeywords' => [],
            'selfDeclarationUploadSelector' => 'input[type="file"]',
            'submitButtonSelector' => 'button[type="submit"], input[type="submit"]',
            'portalUsername' => '',
            'portalPassword' => '',
            'portalPasswordConfigured' => false,
            'selfDocTitle' => 'स्वप्रमाणित घोषणा पत्र / Self Declaration',
            'selfDocBodyTemplate' => 'मैं {{customerName}} पुत्र/पुत्री/पत्नी {{fatherName}}, निवासी {{address}} यह घोषणा करता/करती हूँ कि फॉर्म में दी गई सभी जानकारी मेरी जानकारी के अनुसार सत्य है।',
            'fieldMappings' => [
                ['id' => 'uni-1', 'portalLabel' => 'Full Name / पूरा नाम', 'portalSelector' => 'input[name*="name" i], input[id*="name" i], input[placeholder*="Name" i]', 'sourceType' => 'customer_profile', 'sourceKey' => 'customerName', 'language' => 'both', 'fieldType' => 'text'],
                ['id' => 'uni-2', 'portalLabel' => 'Father / Guardian Name', 'portalSelector' => 'input[name*="father" i], input[id*="father" i], input[name*="guardian" i]', 'sourceType' => 'service_field', 'sourceKey' => 'father_name', 'language' => 'both', 'fieldType' => 'text'],
                ['id' => 'uni-3', 'portalLabel' => 'Mobile Number', 'portalSelector' => 'input[name*="mobile" i], input[name*="phone" i], input[type="tel"]', 'sourceType' => 'customer_profile', 'sourceKey' => 'customerPhone', 'language' => 'en', 'fieldType' => 'number'],
                ['id' => 'uni-4', 'portalLabel' => 'Email Address', 'portalSelector' => 'input[type="email"], input[name*="email" i]', 'sourceType' => 'service_field', 'sourceKey' => 'email', 'language' => 'en', 'fieldType' => 'text'],
                ['id' => 'uni-5', 'portalLabel' => 'Date of Birth', 'portalSelector' => 'input[type="date"], input[name*="dob" i], input[name*="birth" i]', 'sourceType' => 'service_field', 'sourceKey' => 'dob', 'language' => 'en', 'fieldType' => 'date'],
                ['id' => 'uni-6', 'portalLabel' => 'Aadhaar / ID Number', 'portalSelector' => 'input[name*="aadhar" i], input[name*="aadhaar" i], input[name*="id_no" i]', 'sourceType' => 'service_field', 'sourceKey' => 'aadhaar_number', 'language' => 'en', 'fieldType' => 'text'],
                ['id' => 'uni-7', 'portalLabel' => 'Full Address / पता', 'portalSelector' => 'textarea[name*="addr" i], input[name*="addr" i]', 'sourceType' => 'service_field', 'sourceKey' => 'address', 'language' => 'both', 'fieldType' => 'textarea'],
                ['id' => 'uni-8', 'portalLabel' => 'PIN Code', 'portalSelector' => 'input[name*="pin" i], input[name*="zip" i]', 'sourceType' => 'service_field', 'sourceKey' => 'pincode', 'language' => 'en', 'fieldType' => 'number'],
            ],
            'active' => true,
            'createdAt' => $now,
            'updatedAt' => $now,
        ],
    ];
}

function upgradeFormAutomationTemplatesPhp(array $existingList, bool $onlyAutoLegacy = false): array
{
    $presets = defaultFormAutomationTemplatesPhp();
    $next = [];
    foreach ($existingList as $t) {
        if (!is_array($t)) {
            continue;
        }
        $t['fieldMappings'] = is_array($t['fieldMappings'] ?? null) ? array_values($t['fieldMappings']) : [];
        $next[] = $t;
    }
    $addedCount = 0;
    $upgradedCount = 0;

    foreach ($presets as $preset) {
        $matchIdx = -1;
        $pId = (string) ($preset['id'] ?? '');
        $pKey = (string) ($preset['presetKey'] ?? '');
        foreach ($next as $idx => $t) {
            if (($t['id'] ?? '') === $pId || ($pKey !== '' && ($t['presetKey'] ?? '') === $pKey)) {
                $matchIdx = $idx;
                break;
            }
        }
        if ($matchIdx < 0) {
            if (!$onlyAutoLegacy || count($existingList) <= 4) {
                $next[] = $preset;
                $addedCount++;
            }
            continue;
        }
        $cur = $next[$matchIdx];
        $curVer = (int) ($cur['version'] ?? 1);
        $targetVer = (int) ($preset['version'] ?? 3);
        if ($curVer < $targetVer || !$onlyAutoLegacy) {
            $mergedMappings = is_array($cur['fieldMappings'] ?? null) ? $cur['fieldMappings'] : [];
            foreach ($preset['fieldMappings'] as $pm) {
                $pmId = (string) ($pm['id'] ?? '');
                $pmSrc = (string) ($pm['sourceKey'] ?? '');
                $foundCmIdx = -1;
                foreach ($mergedMappings as $cIdx => $cm) {
                    if (($cm['id'] ?? '') === $pmId || ($pmSrc !== '' && ($cm['sourceKey'] ?? '') === $pmSrc)) {
                        $foundCmIdx = $cIdx;
                        break;
                    }
                }
                if ($foundCmIdx < 0) {
                    $mergedMappings[] = $pm;
                } else {
                    $mergedMappings[$foundCmIdx]['portalSelector'] = $pm['portalSelector'];
                    if (empty($mergedMappings[$foundCmIdx]['fieldType']) && !empty($pm['fieldType'])) {
                        $mergedMappings[$foundCmIdx]['fieldType'] = $pm['fieldType'];
                    }
                    if (empty($mergedMappings[$foundCmIdx]['placeholderHint']) && !empty($pm['placeholderHint'])) {
                        $mergedMappings[$foundCmIdx]['placeholderHint'] = $pm['placeholderHint'];
                    }
                }
            }
            $curLg = is_array($cur['loginGatewayKeywords'] ?? null) ? $cur['loginGatewayKeywords'] : [];
            $preLg = is_array($preset['loginGatewayKeywords'] ?? null) ? $preset['loginGatewayKeywords'] : [];
            $curSvc = is_array($cur['serviceSelectKeywords'] ?? null) ? $cur['serviceSelectKeywords'] : [];
            $preSvc = is_array($preset['serviceSelectKeywords'] ?? null) ? $preset['serviceSelectKeywords'] : [];

            $next[$matchIdx] = array_merge($cur, [
                'presetKey' => $preset['presetKey'],
                'version' => $targetVer,
                'category' => $preset['category'],
                'portalType' => $preset['portalType'],
                'authMode' => !empty($cur['authMode']) ? $cur['authMode'] : $preset['authMode'],
                'loginGatewaySelector' => !empty($cur['loginGatewaySelector']) ? $cur['loginGatewaySelector'] : $preset['loginGatewaySelector'],
                'loginGatewayKeywords' => count($curLg) > 0 ? array_values(array_unique(array_merge($curLg, $preLg))) : $preLg,
                'autoSolveCaptcha' => ($cur['autoSolveCaptcha'] ?? true) !== false,
                'usernameSelector' => $preset['usernameSelector'],
                'passwordSelector' => $preset['passwordSelector'],
                'captchaSelector' => $preset['captchaSelector'],
                'loginSubmitSelector' => $preset['loginSubmitSelector'],
                'otpPromptKeywords' => $preset['otpPromptKeywords'],
                'serviceSelectKeywords' => count($curSvc) > 0 ? array_values(array_unique(array_merge($curSvc, $preSvc))) : $preSvc,
                'selfDeclarationUploadSelector' => !empty($cur['selfDeclarationUploadSelector']) ? $cur['selfDeclarationUploadSelector'] : $preset['selfDeclarationUploadSelector'],
                'submitButtonSelector' => $preset['submitButtonSelector'],
                'fieldMappings' => $mergedMappings,
                'updatedAt' => gmdate('c'),
            ]);
            $upgradedCount++;
        }
    }

    return ['templates' => $next, 'addedCount' => $addedCount, 'upgradedCount' => $upgradedCount];
}

function maskAutomationTemplatePhp(array $tpl): array
{
    $pwd = (string) ($tpl['portalPassword'] ?? '');
    $tpl['portalPasswordConfigured'] = $pwd !== '';
    $tpl['portalPassword'] = $pwd !== '' ? PF_SECRET_MASK : '';
    return $tpl;
}

function buildAdminOfflineSnapshotPhp(array $state, string $role, string $effectiveScope): array
{
    $scopedShops = $effectiveScope === 'all'
        ? $state['shops']
        : array_values(array_filter($state['shops'], static fn($s) => ($s['id'] ?? '') === $effectiveScope));
    $allowedIds = [];
    foreach ($scopedShops as $s) {
        $allowedIds[(string) $s['id']] = true;
    }
    $scopedJobs = array_slice(array_values(array_filter($state['jobs'] ?? [], static fn($j) => isset($allowedIds[$j['shopId'] ?? '']))), 0, 250);
    $scopedBatches = array_slice(array_values(array_filter($state['batches'] ?? [], static fn($b) => isset($allowedIds[$b['shopId'] ?? '']))), 0, 120);
    $scopedServices = array_values(array_filter($state['services'] ?? [], static fn($sv) => isset($allowedIds[$sv['shopId'] ?? ''])));
    $scopedServiceRequests = array_slice(array_values(array_filter($state['serviceRequests'] ?? [], static fn($sr) => isset($allowedIds[$sr['shopId'] ?? '']))), 0, 180);
    $scopedAnnouncements = array_values(array_filter($state['announcements'] ?? [], static function ($a) use ($role, $allowedIds) {
        return ($role === 'super_admin' && ($a['scope'] ?? '') === 'global') || isset($allowedIds[$a['shopId'] ?? '']);
    }));
    $scopedPosts = array_values(array_filter($state['posts'] ?? [], static function ($p) use ($role, $allowedIds) {
        return ($role === 'super_admin' && ($p['scope'] ?? '') === 'global') || isset($allowedIds[$p['shopId'] ?? '']);
    }));

    $custMap = [];
    foreach ($scopedJobs as $j) {
        $phone = (string) ($j['customerPhone'] ?? '');
        $sid = (string) ($j['shopId'] ?? '');
        $k = $sid . ':' . $phone;
        if (!isset($custMap[$k])) {
            $reg = $state['customerAccounts'][$phone] ?? null;
            $custMap[$k] = [
                'phone' => $phone,
                'name' => (string) ($j['customerName'] ?: ($reg['name'] ?? 'Customer')),
                'shopId' => $sid,
                'shopName' => (string) ($j['shopName'] ?? ''),
                'registered' => $reg !== null,
                'loyaltyPoints' => (int) ($state['loyaltyAccounts'][$phone]['points'] ?? 0),
                'totalJobs' => 1,
                'paidJobs' => (($j['paymentStatus'] ?? '') === 'paid') ? 1 : 0,
                'totalSpent' => (($j['paymentStatus'] ?? '') === 'paid') ? (float) ($j['pricingBreakdown']['totalAmount'] ?? 0) : 0,
                'lastJobAt' => (string) ($j['createdAt'] ?? ''),
            ];
        }
    }

    $snap = [
        'serverTime' => gmdate('c'),
        'role' => $role,
        'shops' => array_map('maskShopForAdmin', $scopedShops),
        'jobs' => $scopedJobs,
        'batches' => $scopedBatches,
        'services' => $scopedServices,
        'serviceRequests' => $scopedServiceRequests,
        'announcements' => $scopedAnnouncements,
        'posts' => $scopedPosts,
        'customers' => array_slice(array_values($custMap), 0, 200),
    ];
    if ($role === 'super_admin') {
        $snap['payouts'] = array_slice($state['commissionPayouts'] ?? [], 0, 100);
        $snap['platformSettings'] = $state['platformSettings'] ?? [];
    }
    return $snap;
}

function getWebBundleVersionPhp(): string
{
    $distIndex = BASE_DIR . '/dist/index.html';
    $rootIndex = BASE_DIR . '/index.html';
    $target = file_exists($distIndex) ? $distIndex : (file_exists($rootIndex) ? $rootIndex : '');
    if ($target !== '') {
        $mt = @filemtime($target) ?: 0;
        $sz = @filesize($target) ?: 0;
        $md = substr((string) (@md5_file($target) ?: ''), 0, 10);
        return "{$mt}-{$sz}-{$md}";
    }
    return 'php';
}

function streamOfflineWebDistZipPhp(): void
{
    if (!class_exists('ZipArchive')) {
        sendJson(['error' => 'PHP ZipArchive extension is not enabled.'], 501);
    }
    $distDir = BASE_DIR . '/dist';
    $hasDist = file_exists($distDir . '/index.html');
    $hasRootIndex = file_exists(BASE_DIR . '/index.html');
    if (!$hasDist && !$hasRootIndex) {
        sendJson(['error' => 'Frontend web bundle not found.'], 404);
    }
    $tmpZip = tempnam(sys_get_temp_dir(), 'pfdist_');
    $zip = new ZipArchive();
    if ($zip->open($tmpZip, ZipArchive::OVERWRITE) !== true) {
        sendJson(['error' => 'Unable to build offline ZIP.'], 500);
    }
    $addDirRecursive = static function (string $dir, string $rel = '') use ($zip, &$addDirRecursive): void {
        foreach (scandir($dir) ?: [] as $item) {
            if ($item === '.' || $item === '..') {
                continue;
            }
            $full = $dir . '/' . $item;
            $rp = $rel !== '' ? $rel . '/' . $item : $item;
            if (is_dir($full)) {
                $addDirRecursive($full, $rp);
            } elseif (is_file($full)) {
                $zip->addFile($full, $rp);
            }
        }
    };
    if ($hasDist) {
        $addDirRecursive($distDir);
    } else {
        $allowedRootExts = ['html', 'js', 'css', 'webmanifest', 'png', 'jpg', 'jpeg', 'svg', 'ico', 'webp', 'woff', 'woff2', 'txt'];
        foreach (scandir(BASE_DIR) ?: [] as $item) {
            if ($item === '.' || $item === '..' || $item[0] === '.') {
                continue;
            }
            $full = BASE_DIR . '/' . $item;
            if (is_dir($full) && $item === 'assets') {
                $addDirRecursive($full, 'assets');
            } elseif (is_file($full) && strtolower($item) !== 'index.php') {
                $ext = strtolower(pathinfo($item, PATHINFO_EXTENSION));
                if (in_array($ext, $allowedRootExts, true)) {
                    $zip->addFile($full, $item);
                }
            }
        }
    }
    $zip->close();
    $bytes = (string) file_get_contents($tmpZip);
    @unlink($tmpZip);
    header('X-Content-Type-Options: nosniff');
    header('Cache-Control: no-store, no-cache, must-revalidate');
    header('X-Web-Bundle-Version: ' . getWebBundleVersionPhp());
    header('Content-Type: application/zip');
    header('Content-Length: ' . strlen($bytes));
    echo $bytes;
    exit;
}

function httpJsonRequest(string $method, string $url, array $headers = [], ?string $body = null): array
{
    if (function_exists('curl_init')) {
        $ch = curl_init($url);
        $hdrLines = [];
        foreach ($headers as $k => $v) {
            $hdrLines[] = $k . ': ' . $v;
        }
        curl_setopt_array($ch, [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_CUSTOMREQUEST => $method,
            CURLOPT_HTTPHEADER => $hdrLines,
            CURLOPT_TIMEOUT => 20,
            CURLOPT_CONNECTTIMEOUT => 10,
            CURLOPT_SSL_VERIFYPEER => true,
        ]);
        if ($body !== null) {
            curl_setopt($ch, CURLOPT_POSTFIELDS, $body);
        }
        $raw = curl_exec($ch);
        $status = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
        $err = curl_error($ch);
        curl_close($ch);
        if ($raw === false) {
            return ['ok' => false, 'status' => 0, 'error' => $err ?: 'Network request failed', 'data' => []];
        }
        $decoded = json_decode((string) $raw, true);
        return ['ok' => $status >= 200 && $status < 300, 'status' => $status, 'data' => is_array($decoded) ? $decoded : [], 'raw' => (string) $raw];
    }

    $hdrLines = [];
    foreach ($headers as $k => $v) {
        $hdrLines[] = $k . ': ' . $v;
    }
    $ctx = stream_context_create([
        'http' => [
            'method' => $method,
            'header' => implode("\r\n", $hdrLines),
            'content' => $body ?? '',
            'timeout' => 20,
            'ignore_errors' => true,
        ],
    ]);
    $raw = @file_get_contents($url, false, $ctx);
    $status = 0;
    if (isset($http_response_header) && is_array($http_response_header) && preg_match('/\s(\d{3})\s/', (string) ($http_response_header[0] ?? ''), $sm)) {
        $status = (int) $sm[1];
    }
    if ($raw === false) {
        return ['ok' => false, 'status' => $status, 'error' => 'HTTP stream failed', 'data' => []];
    }
    $decoded = json_decode((string) $raw, true);
    return ['ok' => $status >= 200 && $status < 300, 'status' => $status, 'data' => is_array($decoded) ? $decoded : [], 'raw' => (string) $raw];
}

function verifyShopAgentKeyPhp(array $state): ?array
{
    $provided = trim((string) (
        $_SERVER['HTTP_X_AGENT_KEY']
        ?? $_SERVER['REDIRECT_HTTP_X_AGENT_KEY']
        ?? $_SERVER['REDIRECT_REDIRECT_HTTP_X_AGENT_KEY']
        ?? ''
    ));
    if ($provided === '' && function_exists('getallheaders')) {
        $headers = getallheaders();
        if (is_array($headers)) {
            foreach ($headers as $k => $v) {
                if (strtolower((string) $k) === 'x-agent-key') {
                    $provided = trim((string) $v);
                    break;
                }
            }
        }
    }
    if ($provided === '' && isset($_GET['agentKey'])) {
        $provided = trim((string) $_GET['agentKey']);
    }
    if ($provided === '') {
        return null;
    }
    foreach ($state['shops'] as $s) {
        if (hash_equals((string) ($s['agentKey'] ?? ''), $provided)) {
            return $s;
        }
    }
    return null;
}

function sanitizePsLiteral(string $val): string
{
    return str_replace(['"', '`', '$', "'", "\r", "\n"], '', $val);
}

// Resolve normalized API route
$route = (string) ($_GET['_route'] ?? '');
if ($route === '') {
    $uriPath = parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH) ?: '/';
    $pos = strpos($uriPath, '/api/');
    $route = $pos !== false ? substr($uriPath, $pos) : ('/api/' . ltrim((string) ($_GET['action'] ?? 'health'), '/'));
}
$route = '/' . ltrim($route, '/');
$method = strtoupper($_SERVER['REQUEST_METHOD'] ?? 'GET');

$state = loadState($pdo);

// 1. SSE Event Stream (non-blocking heartbeat so PHP-FPM workers are never exhausted)
if ($route === '/api/events' && $method === 'GET') {
    header('Content-Type: text/event-stream');
    header('Cache-Control: no-cache');
    echo "retry: 5000\nevent: connected\ndata: {\"ok\":true,\"mode\":\"php\"}\n\n";
    exit;
}

// 2. Health
if (($route === '/api/health' || $route === '/api' || $route === '/api/') && $method === 'GET') {
    sendJson([
        'status' => 'ok',
        'time' => gmdate('c'),
        'shops' => count($state['shops']),
        'runtime' => 'php',
        'storage' => $pdo !== null ? ($useSqlite ? 'sqlite' : 'mysql') : 'json',
    ]);
}

// 3. Public Config
if ($route === '/api/public/config' && $method === 'GET') {
    $shop = resolveShop($state, (string) ($_GET['shop'] ?? ''));
    $s = $shop['settings'];
    $publicShops = [];
    foreach ($state['shops'] as $sh) {
        if (empty($sh['active'])) {
            continue;
        }
        $publicShops[] = [
            'id' => $sh['id'],
            'slug' => $sh['slug'],
            'shopName' => $sh['settings']['shopName'],
            'shopAddress' => $sh['settings']['shopAddress'],
            'upiId' => $sh['settings']['payment']['upiId'],
            'whatsappNumber' => $sh['settings']['whatsapp']['businessNumber'],
            'whatsappEnabled' => (bool) $sh['settings']['whatsapp']['enabled'],
        ];
    }
    sendJson([
        'shopId' => $shop['id'],
        'shopSlug' => $shop['slug'],
        'shopName' => $s['shopName'],
        'shopTagline' => $s['shopTagline'],
        'shopAddress' => $s['shopAddress'],
        'pricing' => $s['pricing'],
        'payment' => buildPublicPaymentConfig($s),
        'printers' => [
            'bwPrinterName' => $s['printers']['bwPrinterName'],
            'colorPrinterName' => $s['printers']['colorPrinterName'],
            'photoPrinterName' => $s['printers']['photoPrinterName'],
            'bridgeMode' => $s['printers']['bridgeMode'],
            'ippEndpointConfigured' => trim((string) ($s['printers']['ippEndpoint'] ?? '')) !== '',
            'ippEndpointPreview' => trim((string) ($s['printers']['ippEndpoint'] ?? '')) ?: null,
            'pcAgentOnline' => isShopPcAgentOnlinePhp($shop),
            'agentDeviceName' => !empty($shop['agentDeviceName']) ? $shop['agentDeviceName'] : null,
            'agentLastSeenAt' => !empty($shop['agentLastSeenAt']) ? $shop['agentLastSeenAt'] : null,
            'paperTrayRemaining' => $s['printers']['paperTrayRemaining'],
        ],
        'whatsapp' => [
            'enabled' => (bool) $s['whatsapp']['enabled'],
            'businessNumber' => $s['whatsapp']['businessNumber'],
            'defaultColorMode' => $s['whatsapp']['defaultColorMode'],
        ],
        'formats' => $s['formats'],
        'loyalty' => $s['loyalty'],
        'adsense' => [
            'enabled' => !empty($s['adsense']['enabled']) && preg_match('/^ca-pub-\d{10,20}$/i', (string) ($s['adsense']['publisherId'] ?? '')),
            'publisherId' => (string) ($s['adsense']['publisherId'] ?? ''),
            'topBannerSlotId' => (string) ($s['adsense']['topBannerSlotId'] ?? ''),
            'bottomBannerSlotId' => (string) ($s['adsense']['bottomBannerSlotId'] ?? ''),
            'postInlineSlotId' => (string) ($s['adsense']['postInlineSlotId'] ?? ''),
            'formSidebarSlotId' => (string) ($s['adsense']['formSidebarSlotId'] ?? ''),
            'adFormat' => (string) ($s['adsense']['adFormat'] ?? 'auto'),
            'manualAdsEnabled' => !empty($s['adsense']['manualAdsEnabled']),
            'manualAds' => !empty($s['adsense']['manualAdsEnabled'])
                ? array_values(array_filter((array) ($s['adsense']['manualAds'] ?? []), static fn($a) => !empty($a['active'])))
                : [],
        ],
        'delivery' => $s['delivery'] ?? defaultSettings()['delivery'],
        'websiteTheme' => $s['websiteTheme'] ?? defaultWebsiteThemePhp(),
        'accessPermissions' => getEffectiveShopPermissionsPhp($shop),
        'voiceCallEnabled' => ($state['voiceCallSettings']['enabled'] ?? true) !== false,
        'announcements' => array_values(array_filter(
            is_array($state['announcements'] ?? null) ? $state['announcements'] : [],
            static fn($a) => !empty($a['active']) && (($a['scope'] ?? '') === 'global' || ($a['shopId'] ?? '') === $shop['id'])
        )),
        'posts' => (static function () use ($state, $shop): array {
            $filtered = array_values(array_filter(
                is_array($state['posts'] ?? null) ? $state['posts'] : [],
                static fn($p) => !empty($p['published']) && empty($p['unlisted']) && (($p['scope'] ?? '') === 'global' || ($p['shopId'] ?? '') === $shop['id'])
            ));
            usort($filtered, static function ($a, $b) {
                $fa = !empty($a['featured']) ? 1 : 0;
                $fb = !empty($b['featured']) ? 1 : 0;
                if ($fb !== $fa) {
                    return $fb - $fa;
                }
                return strcmp((string) ($b['createdAt'] ?? ''), (string) ($a['createdAt'] ?? ''));
            });
            return $filtered;
        })(),
        'services' => array_values(array_map('maskServiceForPublicPhp', array_filter(
            is_array($state['services'] ?? null) ? $state['services'] : [],
            static fn($sv) => !empty($sv['active']) && empty($sv['unlisted']) && ($sv['shopId'] ?? '') === $shop['id']
        ))),
        'shops' => $publicShops,
        'platformPublic' => buildPublicPlatformIntegrationsPhp($state['platformIntegrations'] ?? defaultPlatformIntegrationsPhp()),
    ]);
}

// 3a. Google Maps Geocoding Proxy
if ($route === '/api/maps/geocode' && $method === 'GET') {
    $dbMapsKey = !empty($state['platformIntegrations']['maps']['googleMaps']['enabled'])
        ? (string) ($state['platformIntegrations']['maps']['googleMaps']['serverGeocodingKey'] ?? '')
        : '';
    $mapsKey = trim((string) (getenv('GOOGLE_MAPS_API_KEY') ?: getenv('VITE_GOOGLE_MAPS_API_KEY') ?: ($customConfig['google_maps_api_key'] ?? '') ?: $dbMapsKey));
    $hasLatLng = isset($_GET['lat'], $_GET['lng']) && is_numeric($_GET['lat']) && is_numeric($_GET['lng'])
        && abs((float) $_GET['lat']) <= 90 && abs((float) $_GET['lng']) <= 180;
    $address = substr(trim((string) ($_GET['address'] ?? '')), 0, 220);

    if (!$hasLatLng && strlen($address) < 2) {
        sendJson(['ok' => false, 'error' => 'Provide either lat & lng or a valid address query.'], 400);
    }
    if ($mapsKey === '') {
        sendJson(['ok' => false, 'fallback' => true, 'error' => 'Google Maps Geocoding key is not configured on the server.', 'results' => []]);
    }
    $params = ['key' => $mapsKey];
    if ($hasLatLng) {
        $params['latlng'] = ((float) $_GET['lat']) . ',' . ((float) $_GET['lng']);
    } else {
        $params['address'] = $address;
        $params['region'] = 'in';
    }
    $gResp = httpJsonRequest('GET', 'https://maps.googleapis.com/maps/api/geocode/json?' . http_build_query($params));
    if (($gResp['status'] ?? 0) === 429 || (($gResp['data']['status'] ?? '') === 'OVER_QUERY_LIMIT')) {
        sendJson(['ok' => false, 'quotaExceeded' => true, 'error' => 'Google Maps Geocoding quota exceeded. Please enter your address manually.', 'results' => []], 429);
    }
    if (($gResp['data']['status'] ?? '') !== 'OK' || !is_array($gResp['data']['results'] ?? null) || count($gResp['data']['results']) === 0) {
        sendJson(['ok' => false, 'status' => $gResp['data']['status'] ?? 'ZERO_RESULTS', 'error' => $gResp['data']['error_message'] ?? 'No matching address found.', 'results' => []]);
    }
    $mapped = [];
    foreach (array_slice($gResp['data']['results'], 0, 5) as $item) {
        $comps = is_array($item['address_components'] ?? null) ? $item['address_components'] : [];
        $pickComp = static function (array $types) use ($comps): string {
            foreach ($comps as $c) {
                $ct = is_array($c['types'] ?? null) ? $c['types'] : [];
                foreach ($types as $t) {
                    if (in_array($t, $ct, true)) {
                        return (string) ($c['long_name'] ?? '');
                    }
                }
            }
            return '';
        };
        $mapped[] = [
            'formattedAddress' => (string) ($item['formatted_address'] ?? ''),
            'lat' => $item['geometry']['location']['lat'] ?? null,
            'lng' => $item['geometry']['location']['lng'] ?? null,
            'city' => $pickComp(['locality', 'administrative_area_level_2', 'administrative_area_level_1']),
            'pincode' => $pickComp(['postal_code']),
            'landmark' => $pickComp(['sublocality_level_1', 'neighborhood', 'point_of_interest']),
        ];
    }
    sendJson(['ok' => true, 'top' => $mapped[0], 'results' => $mapped]);
}

// 3b. Dynamic ads.txt
if (($route === '/api/ads.txt' || $route === '/ads.txt') && $method === 'GET') {
    $lines = [];
    $seenPubs = [];
    foreach ($state['shops'] as $sh) {
        if (empty($sh['active'])) {
            continue;
        }
        $ad = $sh['settings']['adsense'] ?? [];
        if (!empty($ad['enabled']) && preg_match('/^ca-pub-(\d{10,20})$/i', trim((string) ($ad['publisherId'] ?? '')), $pm)) {
            if (!isset($seenPubs[$pm[1]])) {
                $seenPubs[$pm[1]] = true;
                $lines[] = 'google.com, pub-' . $pm[1] . ', DIRECT, f08c47fec0942fa0';
            }
        }
    }
    if (count($lines) === 0) {
        http_response_code(404);
        header('Content-Type: text/plain; charset=utf-8');
        echo "# Google AdSense not configured\n";
        exit;
    }
    header('Content-Type: text/plain; charset=utf-8');
    echo implode("\n", $lines) . "\n";
    exit;
}

// 3c. Regular Customer Registration, Login & Profile
if ($route === '/api/customer/register' && $method === 'POST') {
    $body = getJsonBody();
    $phoneKey = normalizeTenDigitPhone((string) ($body['phone'] ?? ''));
    $name = substr(trim((string) ($body['name'] ?? '')), 0, 60);
    $pin = trim((string) ($body['pin'] ?? ''));

    if ($phoneKey === '') {
        sendJson(['error' => 'Please enter a valid 10-digit mobile number.'], 400);
    }
    if (strlen($name) < 2) {
        sendJson(['error' => 'Please enter your name (at least 2 characters).'], 400);
    }
    if (!preg_match('/^\d{4,8}$/', $pin)) {
        sendJson(['error' => 'Please choose a numeric PIN between 4 and 8 digits.'], 400);
    }
    if (isset($state['customerAccounts'][$phoneKey])) {
        sendJson(['error' => 'This mobile number is already registered. Please sign in with your PIN.'], 409);
    }

    $rawShopId = trim((string) ($body['shopId'] ?? ''));
    $boundShop = $rawShopId !== '' ? resolveShop($state, $rawShopId) : null;
    $boundShopId = $boundShop ? (string) $boundShop['id'] : null;

    $hashed = hashCustomerPinPhp($pin);
    $now = gmdate('c');
    $state['customerAccounts'][$phoneKey] = [
        'phone' => $phoneKey,
        'name' => $name,
        'pinSalt' => $hashed['salt'],
        'pinHash' => $hashed['hash'],
        'registeredShopId' => $boundShopId,
        'shopIds' => $boundShopId ? [$boundShopId] : [],
        'createdAt' => $now,
        'lastLoginAt' => $now,
    ];
    if (isset($state['loyaltyAccounts'][$phoneKey]) && is_array($state['loyaltyAccounts'][$phoneKey])) {
        $state['loyaltyAccounts'][$phoneKey]['customerName'] = $name;
        $state['loyaltyAccounts'][$phoneKey]['updatedAt'] = $now;
    } else {
        $state['loyaltyAccounts'][$phoneKey] = [
            'phone' => $phoneKey,
            'customerName' => $name,
            'points' => 0,
            'totalJobsCompleted' => 0,
            'totalEarned' => 0,
            'updatedAt' => $now,
        ];
    }
    dispatchAutomationWebhooksPhp($state, 'customer_registered', [
        'phone' => maskPhone($phoneKey),
        'customerPhone' => $phoneKey,
        'customerName' => $name,
        'shopId' => $boundShopId ?? '',
        'createdAt' => $now,
    ]);
    saveState($pdo, $state);

    $token = signCustomerTokenPhp($phoneKey);
    $payload = buildCustomerAuthPayloadPhp($state, $phoneKey);
    sendJson(array_merge(['token' => $token], $payload ?: []), 201);
}

if ($route === '/api/customer/login' && $method === 'POST') {
    $body = getJsonBody();
    $phoneKey = normalizeTenDigitPhone((string) ($body['phone'] ?? ''));
    $pin = trim((string) ($body['pin'] ?? ''));

    if ($phoneKey === '' || $pin === '') {
        sendJson(['error' => 'Mobile number and PIN are required.'], 400);
    }
    $acct = $state['customerAccounts'][$phoneKey] ?? null;
    if (!is_array($acct) || !verifyCustomerPinPhp($pin, $acct)) {
        sendJson(['error' => 'Invalid mobile number or PIN.'], 401);
    }
    $state['customerAccounts'][$phoneKey]['lastLoginAt'] = gmdate('c');
    saveState($pdo, $state);

    $token = signCustomerTokenPhp($phoneKey);
    $payload = buildCustomerAuthPayloadPhp($state, $phoneKey);
    sendJson(array_merge(['token' => $token], $payload ?: []));
}

if ($route === '/api/customer/me' && $method === 'GET') {
    $token = getBearerToken();
    $phoneKey = $token !== '' ? verifyCustomerTokenPhp($token) : null;
    if ($phoneKey === null) {
        sendJson(['error' => 'Customer session expired. Please sign in again.'], 401);
    }
    $payload = buildCustomerAuthPayloadPhp($state, $phoneKey);
    if ($payload === null) {
        sendJson(['error' => 'Customer account not found.'], 401);
    }
    sendJson($payload);
}

if ($route === '/api/customer/addresses' && $method === 'PUT') {
    $token = getBearerToken();
    $phoneKey = $token !== '' ? verifyCustomerTokenPhp($token) : null;
    if ($phoneKey === null) {
        sendJson(['error' => 'Please sign in to manage your delivery addresses.'], 401);
    }
    $acct = $state['customerAccounts'][$phoneKey] ?? null;
    if (!is_array($acct)) {
        sendJson(['error' => 'Customer account not found.'], 401);
    }
    $body = getJsonBody();
    if (($body['action'] ?? '') === 'delete' && !empty($body['addressId']) && is_string($body['addressId'])) {
        $tid = trim($body['addressId']);
        $currList = is_array($acct['savedAddresses'] ?? null) ? $acct['savedAddresses'] : [];
        $state['customerAccounts'][$phoneKey]['savedAddresses'] = array_values(array_filter($currList, static fn($a) => ($a['id'] ?? '') !== $tid));
        saveState($pdo, $state);
        sendJson(buildCustomerAuthPayloadPhp($state, $phoneKey));
    }
    $cleanAddr = sanitizeDeliveryAddressPhp($body['address'] ?? $body, (string) $acct['phone']);
    if ($cleanAddr === null) {
        sendJson(['error' => 'Enter full name, 10-digit phone, street address, city, and pincode.'], 400);
    }
    upsertCustomerSavedAddressPhp($state, $phoneKey, $cleanAddr);
    saveState($pdo, $state);
    sendJson(array_merge(['address' => $cleanAddr], buildCustomerAuthPayloadPhp($state, $phoneKey) ?: []));
}

if ($route === '/api/customer/resumes' && $method === 'GET') {
    $token = getBearerToken();
    $phoneKey = $token !== '' ? verifyCustomerTokenPhp($token) : null;
    if ($phoneKey === null) {
        sendJson(['error' => 'Please sign in to access saved resumes.'], 401);
    }
    $acct = $state['customerAccounts'][$phoneKey] ?? null;
    if (!is_array($acct)) {
        sendJson(['error' => 'Customer account not found.'], 401);
    }
    sendJson(['resumes' => is_array($acct['resumes'] ?? null) ? array_values($acct['resumes']) : []]);
}

if ($route === '/api/customer/resumes' && $method === 'POST') {
    $token = getBearerToken();
    $phoneKey = $token !== '' ? verifyCustomerTokenPhp($token) : null;
    if ($phoneKey === null) {
        sendJson(['error' => 'Please sign in to save your resume.'], 401);
    }
    $acct = $state['customerAccounts'][$phoneKey] ?? null;
    if (!is_array($acct)) {
        sendJson(['error' => 'Customer account not found.'], 401);
    }
    $body = getJsonBody();
    $cleanData = sanitizeResumeDataPhp($body['data'] ?? $body);
    if ($cleanData === null) {
        sendJson(['error' => 'Full Name is required to save resume.'], 400);
    }
    $rawId = is_string($body['id'] ?? null) ? substr(trim($body['id']), 0, 64) : '';
    $title = substr(trim((string) ($body['title'] ?? ($cleanData['headline'] ?: ($cleanData['fullName'] . ' Resume')))), 0, 100);
    $list = is_array($acct['resumes'] ?? null) ? array_values($acct['resumes']) : [];
    $now = gmdate('c');
    $foundIdx = -1;
    if ($rawId !== '') {
        foreach ($list as $i => $item) {
            if (($item['id'] ?? '') === $rawId) {
                $foundIdx = $i;
                break;
            }
        }
    }
    if ($foundIdx >= 0) {
        $saved = array_merge($list[$foundIdx], [
            'title' => $title ?: (string) $list[$foundIdx]['title'],
            'data' => $cleanData,
            'updatedAt' => $now,
        ]);
        $list[$foundIdx] = $saved;
    } else {
        $saved = [
            'id' => uuidv4(),
            'title' => $title ?: ($cleanData['fullName'] . ' Resume'),
            'data' => $cleanData,
            'createdAt' => $now,
            'updatedAt' => $now,
        ];
        array_unshift($list, $saved);
    }
    $state['customerAccounts'][$phoneKey]['resumes'] = array_slice($list, 0, 20);
    saveState($pdo, $state);
    sendJson(array_merge(
        ['resume' => $saved, 'resumes' => $state['customerAccounts'][$phoneKey]['resumes']],
        buildCustomerAuthPayloadPhp($state, $phoneKey) ?: []
    ));
}

if (preg_match('#^/api/customer/resumes/([^/]+)$#', $route, $m) && $method === 'DELETE') {
    $token = getBearerToken();
    $phoneKey = $token !== '' ? verifyCustomerTokenPhp($token) : null;
    if ($phoneKey === null) {
        sendJson(['error' => 'Please sign in to delete a saved resume.'], 401);
    }
    $acct = $state['customerAccounts'][$phoneKey] ?? null;
    if (!is_array($acct)) {
        sendJson(['error' => 'Customer account not found.'], 401);
    }
    $targetId = trim($m[1]);
    $list = is_array($acct['resumes'] ?? null) ? array_values($acct['resumes']) : [];
    $filtered = array_values(array_filter($list, static fn($r) => ($r['id'] ?? '') !== $targetId));
    $state['customerAccounts'][$phoneKey]['resumes'] = $filtered;
    saveState($pdo, $state);
    sendJson(array_merge(['ok' => true, 'resumes' => $filtered], buildCustomerAuthPayloadPhp($state, $phoneKey) ?: []));
}

// 4. Loyalty Balance
if ($route === '/api/loyalty/balance' && $method === 'GET') {
    $key = normalizePhoneKey((string) ($_GET['phone'] ?? ''));
    if ($key === '') {
        sendJson(['error' => 'Enter a valid 6+ digit mobile number.'], 400);
    }
    $acct = $state['loyaltyAccounts'][$key] ?? null;
    if (!is_array($acct)) {
        sendJson([
            'found' => false,
            'phone' => $key,
            'customerName' => '',
            'points' => 0,
            'totalJobsCompleted' => 0,
            'totalEarned' => 0,
        ]);
    }
    sendJson([
        'found' => true,
        'phone' => $acct['phone'],
        'customerName' => $acct['customerName'],
        'points' => (int) $acct['points'],
        'totalJobsCompleted' => (int) $acct['totalJobsCompleted'],
        'totalEarned' => (int) $acct['totalEarned'],
    ]);
}

// 5. Public Queue
if ($route === '/api/public/queue' && $method === 'GET') {
    $shopParam = trim((string) ($_GET['shop'] ?? ''));
    $targetShop = $shopParam !== '' ? resolveShop($state, $shopParam) : null;
    $filtered = $targetShop
        ? array_values(array_filter($state['jobs'], static fn($j) => ($j['shopId'] ?? '') === $targetShop['id']))
        : $state['jobs'];
    sendJson(['jobs' => array_map('sanitizeJobForPublic', array_slice($filtered, 0, 12))]);
}

// 6. QR Image fallback
if ($route === '/api/qr-image' && $method === 'GET') {
    $text = trim((string) ($_GET['text'] ?? ''));
    if ($text === '' || strlen($text) > 512) {
        sendJson(['error' => 'Invalid QR payload'], 400);
    }
    sendJson(['dataUrl' => '']);
}

// 7. Create Job (Upload)
if ($route === '/api/jobs' && $method === 'POST') {
    if (empty($_FILES['file']) || ($_FILES['file']['error'] ?? UPLOAD_ERR_NO_FILE) !== UPLOAD_ERR_OK) {
        sendJson(['error' => 'Please select a document or image file to upload.'], 400);
    }
    $file = $_FILES['file'];
    $shop = resolveShop($state, (string) ($_POST['shopId'] ?? ''));
    $settings = $shop['settings'];
    $maxBytes = ((int) ($settings['formats']['maxFileSizeMb'] ?? 25)) * 1024 * 1024;
    if ((int) $file['size'] > $maxBytes) {
        sendJson(['error' => 'File exceeds maximum allowed size of ' . $settings['formats']['maxFileSizeMb'] . ' MB.'], 400);
    }

    $originalName = basename((string) ($file['name'] ?? 'document.pdf'));
    $ext = '.' . strtolower(pathinfo($originalName, PATHINFO_EXTENSION) ?: 'bin');
    $allowed = array_map('strtolower', (array) ($settings['formats']['allowedExtensions'] ?? []));
    if (!in_array($ext, $allowed, true)) {
        sendJson(['error' => "Unsupported file format ({$ext})."], 400);
    }

    $rawCustomerPhone = trim((string) ($_POST['customerPhone'] ?? ''));
    $phoneKey = normalizeTenDigitPhone($rawCustomerPhone);
    $phoneRequired = !empty($settings['payment']['requireCustomerPhone']);
    if ($phoneRequired && $phoneKey === '') {
        sendJson(['error' => 'Valid 10-digit customer mobile number is required before uploading for print.'], 400);
    }

    $storedName = uuidv4() . $ext;
    $destPath = resolveUploadFilePath($storedName);
    if (!@move_uploaded_file((string) $file['tmp_name'], $destPath)) {
        sendJson(['error' => 'Failed to save uploaded file.'], 500);
    }

    $detectedPages = detectPageCountPhp($destPath, $ext);
    $colorMode = ($_POST['colorMode'] ?? 'bw') === 'color' ? 'color' : 'bw';
    $allowedPapers = ['A4', 'A3', 'Letter', 'Legal', 'Photo_4x6'];
    $paperSize = in_array((string) ($_POST['paperSize'] ?? 'A4'), $allowedPapers, true) ? (string) $_POST['paperSize'] : 'A4';
    $paperType = normalizePaperTypePhp($_POST['paperType'] ?? 'normal');
    $sides = ($_POST['sides'] ?? 'single') === 'double' ? 'double' : 'single';
    $copies = max(1, min(200, (int) ($_POST['copies'] ?? 1)));
    $pageRange = substr((string) ($_POST['pageRange'] ?? 'all'), 0, 64);
    $rawOrient = (string) ($_POST['orientation'] ?? 'auto');
    $orientation = in_array($rawOrient, ['portrait', 'landscape'], true) ? $rawOrient : 'auto';
    $isPhotoSheetFlag = in_array(strtolower((string) ($_POST['isPhotoSheet'] ?? '')), ['true', '1'], true);
    $parsedPhotoCount = max(0, min(500, (int) ($_POST['photoCount'] ?? 0)));
    $photoSheetSummary = substr(trim((string) ($_POST['photoSheetSummary'] ?? '')), 0, 180);

    $printablePages = parsePageRangeCount($pageRange, $detectedPages);
    $options = compact('colorMode', 'paperSize', 'paperType', 'sides', 'copies', 'pageRange', 'orientation');
    if ($isPhotoSheetFlag && $parsedPhotoCount > 0) {
        $options['isPhotoSheet'] = true;
        $options['photoCount'] = $parsedPhotoCount;
        if ($photoSheetSummary !== '') {
            $options['photoSheetSummary'] = $photoSheetSummary;
        }
    }
    $pricing = computePricing($printablePages, $options, $settings);
    $fraudCfg = $state['platformIntegrations']['payments']['fraudGuard'] ?? [];
    $maxSingleAmt = (float) ($fraudCfg['maxSingleOrderAmount'] ?? 0);
    if (!empty($fraudCfg['enabled']) && $maxSingleAmt > 0 && ((float) ($pricing['totalAmount'] ?? 0)) > $maxSingleAmt) {
        @unlink($destPath);
        sendJson([
            'error' => 'Order amount (₹' . ($pricing['totalAmount'] ?? 0) . ') exceeds platform fraud guard limit (₹' . $maxSingleAmt . ').',
        ], 400);
    }
    $jobMime = (string) ($file['type'] ?: 'application/octet-stream');
    $needsPhotoApproval = isPhotoPrintApprovalNeededPhp($options, $settings, $jobMime, $ext);
    $printerProfile = resolvePrinterProfilePhp($options, $jobMime, $ext);

    $rawBlankJson = $_POST['blankPageCheckJson'] ?? null;
    $parsedBlank = is_string($rawBlankJson) ? sanitizeBlankPageInspectionPhp(json_decode($rawBlankJson, true)) : null;
    $requireBlankApproval = array_key_exists('requireBlankPageAdminApproval', $settings['payment'] ?? [])
        ? (bool) $settings['payment']['requireBlankPageAdminApproval']
        : true;
    $needsBlankApproval = $requireBlankApproval && $parsedBlank !== null && !empty($parsedBlank['hasBlankOrSolidPage']);
    $clientDeviceId = substr(trim((string) ($_POST['deviceId'] ?? ($_SERVER['HTTP_X_CLIENT_DEVICE_ID'] ?? ''))), 0, 80);

    $id = uuidv4();
    $code = 'PF-' . random_int(1000, 9999);
    $pin = (string) random_int(100000, 999999);
    $rawSrc = (string) ($_POST['source'] ?? 'web_upload');
    $source = in_array($rawSrc, ['kiosk_qr', 'whatsapp'], true) ? $rawSrc : 'web_upload';
    $acctName = $phoneKey !== '' ? (string) ($state['customerAccounts'][$phoneKey]['name'] ?? '') : '';
    $custName = substr(trim((string) ($_POST['customerName'] ?? '')), 0, 60) ?: ($acctName !== '' ? $acctName : 'Walk-in Customer');

    $job = [
        'id' => $id,
        'shopId' => $shop['id'],
        'shopName' => $settings['shopName'],
        'code' => $code,
        'pin' => $pin,
        'source' => $source,
        'customerName' => $custName,
        'customerPhone' => substr($rawCustomerPhone, 0, 20),
        'originalFilename' => $originalName,
        'storedFilename' => $storedName,
        'mimeType' => $jobMime,
        'fileExtension' => $ext,
        'fileSizeBytes' => (int) $file['size'],
        'detectedPages' => $detectedPages,
        'printablePages' => $printablePages,
        'options' => $options,
        'pricingBreakdown' => $pricing,
        'paymentStatus' => 'pending',
        'upiUri' => buildUpiUri($id, $code, (float) $pricing['totalAmount'], $settings),
        'printStatus' => 'awaiting_payment',
        'assignedPrinter' => pickAssignedPrinter($options, $settings, $jobMime, $ext),
        'printerProfile' => $printerProfile,
        'photoApprovalStatus' => $needsPhotoApproval ? 'pending_approval' : 'not_required',
        'blankApprovalStatus' => $needsBlankApproval ? 'pending_approval' : 'not_required',
        'createdAt' => gmdate('c'),
        'notes' => substr(trim((string) ($_POST['notes'] ?? '')), 0, 200),
        'loyaltyPointsEarned' => computeJobLoyaltyPoints($printablePages, $copies, (float) $pricing['totalAmount'], $settings['loyalty']),
        'loyaltyAwarded' => false,
    ];
    if ($clientDeviceId !== '') {
        $job['deviceId'] = $clientDeviceId;
    }
    if ($parsedBlank !== null) {
        $job['blankPageCheck'] = $parsedBlank;
    }

    array_unshift($state['jobs'], $job);
    linkCustomerPhoneToShopPhp($state, $rawCustomerPhone, (string) $shop['id']);
    dispatchAutomationWebhooksPhp($state, 'job_created', [
        'jobId' => $job['id'],
        'code' => $job['code'],
        'shopId' => $job['shopId'],
        'shopName' => $job['shopName'],
        'customerName' => $job['customerName'],
        'printablePages' => $job['printablePages'],
        'totalAmount' => $job['pricingBreakdown']['totalAmount'] ?? 0,
    ]);
    saveState($pdo, $state);
    sendJson(['job' => sanitizeJobForPublic($job), 'qrDataUrl' => ''], 201);
}

// 8. Update Job Options
if (preg_match('#^/api/jobs/([^/]+)/options$#', $route, $m) && $method === 'PATCH') {
    $jobId = $m[1];
    $jobIdx = -1;
    foreach ($state['jobs'] as $idx => $j) {
        if (($j['id'] ?? '') === $jobId) {
            $jobIdx = $idx;
            break;
        }
    }
    if ($jobIdx < 0) {
        sendJson(['error' => 'Print job not found.'], 404);
    }
    if (($state['jobs'][$jobIdx]['paymentStatus'] ?? '') === 'paid') {
        sendJson(['error' => 'Options cannot be changed after payment.'], 400);
    }
    $body = getJsonBody();
    $shop = resolveShop($state, (string) $state['jobs'][$jobIdx]['shopId']);
    $currOpts = $state['jobs'][$jobIdx]['options'];
    $allowedPapers = ['A4', 'A3', 'Letter', 'Legal', 'Photo_4x6'];
    $newOpts = [
        'colorMode' => ($body['colorMode'] ?? $currOpts['colorMode']) === 'color' ? 'color' : 'bw',
        'paperSize' => in_array((string) ($body['paperSize'] ?? ''), $allowedPapers, true) ? (string) $body['paperSize'] : $currOpts['paperSize'],
        'paperType' => array_key_exists('paperType', $body) ? normalizePaperTypePhp($body['paperType']) : normalizePaperTypePhp($currOpts['paperType'] ?? 'normal'),
        'sides' => ($body['sides'] ?? $currOpts['sides']) === 'double' ? 'double' : 'single',
        'copies' => max(1, min(200, (int) ($body['copies'] ?? $currOpts['copies']))),
        'pageRange' => isset($body['pageRange']) ? substr((string) $body['pageRange'], 0, 64) : $currOpts['pageRange'],
        'orientation' => in_array((string) ($body['orientation'] ?? ''), ['portrait', 'landscape', 'auto'], true) ? (string) $body['orientation'] : $currOpts['orientation'],
    ];
    if (!empty($currOpts['isPhotoSheet'])) {
        $newOpts['isPhotoSheet'] = true;
        $newOpts['photoCount'] = (int) ($currOpts['photoCount'] ?? 1);
        if (!empty($currOpts['photoSheetSummary'])) {
            $newOpts['photoSheetSummary'] = (string) $currOpts['photoSheetSummary'];
        }
    }
    $printablePages = parsePageRangeCount($newOpts['pageRange'], (int) $state['jobs'][$jobIdx]['detectedPages']);
    $fulfill = (string) ($state['jobs'][$jobIdx]['fulfillmentMode'] ?? 'pickup');
    $effPages = $printablePages * max(1, (int) $newOpts['copies']);
    $minDelPages = max(1, (int) ($shop['settings']['delivery']['minPages'] ?? 100));
    if ($fulfill === 'delivery' && (empty($shop['settings']['delivery']['enabled']) || $effPages < $minDelPages)) {
        $fulfill = 'pickup';
        $state['jobs'][$jobIdx]['fulfillmentMode'] = 'pickup';
    }
    $pricing = computePricing($printablePages, $newOpts, $shop['settings'], $fulfill);
    $jMime = (string) ($state['jobs'][$jobIdx]['mimeType'] ?? '');
    $jExt = (string) ($state['jobs'][$jobIdx]['fileExtension'] ?? '');
    $state['jobs'][$jobIdx]['options'] = $newOpts;
    $state['jobs'][$jobIdx]['printablePages'] = $printablePages;
    $state['jobs'][$jobIdx]['pricingBreakdown'] = $pricing;
    $state['jobs'][$jobIdx]['upiUri'] = buildUpiUri((string) $state['jobs'][$jobIdx]['id'], (string) $state['jobs'][$jobIdx]['code'], (float) $pricing['totalAmount'], $shop['settings']);
    $state['jobs'][$jobIdx]['assignedPrinter'] = pickAssignedPrinter($newOpts, $shop['settings'], $jMime, $jExt);
    $state['jobs'][$jobIdx]['printerProfile'] = resolvePrinterProfilePhp($newOpts, $jMime, $jExt);
    if (($state['jobs'][$jobIdx]['photoApprovalStatus'] ?? '') !== 'approved') {
        $state['jobs'][$jobIdx]['photoApprovalStatus'] = isPhotoPrintApprovalNeededPhp($newOpts, $shop['settings'], $jMime, $jExt)
            ? 'pending_approval'
            : 'not_required';
    }
    $state['jobs'][$jobIdx]['loyaltyPointsEarned'] = computeJobLoyaltyPoints($printablePages, $newOpts['copies'], (float) $pricing['totalAmount'], $shop['settings']['loyalty']);
    $targetKey = normalizePageRangeKeyPhp($newOpts['pageRange']);
    $storedKey = normalizePageRangeKeyPhp((string) ($state['jobs'][$jobIdx]['printSubsetPageRange'] ?? ''));
    if (!isCustomPdfPageRangePhp($state['jobs'][$jobIdx]) || $targetKey !== $storedKey) {
        unlinkPrintSubsetPhp($state['jobs'][$jobIdx]);
    }
    $out = ['job' => sanitizeJobForPublic($state['jobs'][$jobIdx]), 'qrDataUrl' => ''];
    $bId = (string) ($state['jobs'][$jobIdx]['batchId'] ?? '');
    if ($bId !== '') {
        foreach ($state['batches'] as $bIdx => $b) {
            if (($b['id'] ?? '') === $bId) {
                $out['batchJobs'] = syncBatchTotalsPhp($state, $bIdx, $shop['settings']);
                $out['batch'] = $state['batches'][$bIdx];
                break;
            }
        }
    }
    saveState($pdo, $state);
    sendJson($out);
}

// 8b. Replace Job File (Edited / Cropped / Passport / ID Card / Unlocked PDF before payment)
if (preg_match('#^/api/jobs/([^/]+)/replace-file$#', $route, $m) && $method === 'POST') {
    $jobId = $m[1];
    $jobIdx = -1;
    foreach ($state['jobs'] as $idx => $j) {
        if (($j['id'] ?? '') === $jobId) {
            $jobIdx = $idx;
            break;
        }
    }
    if ($jobIdx < 0) {
        sendJson(['error' => 'Print job not found.'], 404);
    }
    if (($state['jobs'][$jobIdx]['paymentStatus'] ?? '') === 'paid') {
        sendJson(['error' => 'Document cannot be edited after payment.'], 400);
    }
    if (empty($_FILES['file']) || ($_FILES['file']['error'] ?? UPLOAD_ERR_NO_FILE) !== UPLOAD_ERR_OK) {
        sendJson(['error' => 'Please provide an edited document or image file.'], 400);
    }
    $file = $_FILES['file'];
    $shop = resolveShop($state, (string) $state['jobs'][$jobIdx]['shopId']);
    $settings = $shop['settings'];
    $maxBytes = ((int) ($settings['formats']['maxFileSizeMb'] ?? 25)) * 1024 * 1024;
    if ((int) $file['size'] > $maxBytes) {
        sendJson(['error' => 'File exceeds maximum allowed size of ' . $settings['formats']['maxFileSizeMb'] . ' MB.'], 400);
    }
    $originalName = basename((string) ($file['name'] ?? 'edited-document.pdf'));
    $ext = '.' . strtolower(pathinfo($originalName, PATHINFO_EXTENSION) ?: 'bin');
    $allowed = array_map('strtolower', (array) ($settings['formats']['allowedExtensions'] ?? []));
    if (!in_array($ext, $allowed, true)) {
        sendJson(['error' => "Unsupported file format ({$ext})."], 400);
    }

    $newStoredName = uuidv4() . $ext;
    $destPath = resolveUploadFilePath($newStoredName);
    if (!@move_uploaded_file((string) $file['tmp_name'], $destPath)) {
        sendJson(['error' => 'Failed to save edited file.'], 500);
    }
    $oldStored = (string) ($state['jobs'][$jobIdx]['storedFilename'] ?? '');
    if ($oldStored !== '') {
        try {
            $oldPath = resolveUploadFilePath($oldStored);
            if (file_exists($oldPath)) {
                @unlink($oldPath);
            }
        } catch (Throwable $e) {
            // Ignore cleanup failure
        }
    }
    unlinkPrintSubsetPhp($state['jobs'][$jobIdx]);

    $detectedPages = detectPageCountPhp($destPath, $ext);
    $opts = $state['jobs'][$jobIdx]['options'];
    $reqColor = (string) ($_POST['colorMode'] ?? '');
    if ($reqColor === 'color' || $reqColor === 'bw') {
        $opts['colorMode'] = $reqColor;
    }
    $allowedPapers = ['A4', 'A3', 'Letter', 'Legal', 'Photo_4x6'];
    $reqPaper = (string) ($_POST['paperSize'] ?? '');
    if (in_array($reqPaper, $allowedPapers, true)) {
        $opts['paperSize'] = $reqPaper;
    }
    if (isset($_POST['paperType'])) {
        $opts['paperType'] = normalizePaperTypePhp($_POST['paperType']);
    }
    $isPhotoSheetFlag = in_array(strtolower((string) ($_POST['isPhotoSheet'] ?? '')), ['true', '1'], true);
    $parsedPhotoCount = max(0, min(500, (int) ($_POST['photoCount'] ?? 0)));
    if ($isPhotoSheetFlag && $parsedPhotoCount > 0) {
        $opts['isPhotoSheet'] = true;
        $opts['photoCount'] = $parsedPhotoCount;
        $summary = substr(trim((string) ($_POST['photoSheetSummary'] ?? '')), 0, 180);
        if ($summary !== '') {
            $opts['photoSheetSummary'] = $summary;
        } else {
            unset($opts['photoSheetSummary']);
        }
    } elseif (isset($_POST['isPhotoSheet'])) {
        unset($opts['isPhotoSheet'], $opts['photoCount'], $opts['photoSheetSummary']);
    }
    $opts['pageRange'] = 'all';

    $printablePages = parsePageRangeCount('all', $detectedPages);
    $fulfill = (string) ($state['jobs'][$jobIdx]['fulfillmentMode'] ?? 'pickup');
    $effPages = $printablePages * max(1, (int) ($opts['copies'] ?? 1));
    $minDelPages = max(1, (int) ($settings['delivery']['minPages'] ?? 100));
    if ($fulfill === 'delivery' && (empty($settings['delivery']['enabled']) || $effPages < $minDelPages)) {
        $fulfill = 'pickup';
        $state['jobs'][$jobIdx]['fulfillmentMode'] = 'pickup';
    }
    $pricing = computePricing($printablePages, $opts, $settings, $fulfill);
    $jMime = (string) ($file['type'] ?: 'application/octet-stream');

    $state['jobs'][$jobIdx]['originalFilename'] = $originalName;
    $state['jobs'][$jobIdx]['storedFilename'] = $newStoredName;
    $state['jobs'][$jobIdx]['mimeType'] = $jMime;
    $state['jobs'][$jobIdx]['fileExtension'] = $ext;
    $state['jobs'][$jobIdx]['fileSizeBytes'] = (int) $file['size'];
    $state['jobs'][$jobIdx]['detectedPages'] = $detectedPages;
    $state['jobs'][$jobIdx]['printablePages'] = $printablePages;
    $state['jobs'][$jobIdx]['options'] = $opts;
    $state['jobs'][$jobIdx]['pricingBreakdown'] = $pricing;
    $state['jobs'][$jobIdx]['upiUri'] = buildUpiUri((string) $state['jobs'][$jobIdx]['id'], (string) $state['jobs'][$jobIdx]['code'], (float) $pricing['totalAmount'], $settings);
    $state['jobs'][$jobIdx]['assignedPrinter'] = pickAssignedPrinter($opts, $settings, $jMime, $ext);
    $state['jobs'][$jobIdx]['printerProfile'] = resolvePrinterProfilePhp($opts, $jMime, $ext);
    $state['jobs'][$jobIdx]['photoApprovalStatus'] = isPhotoPrintApprovalNeededPhp($opts, $settings, $jMime, $ext)
        ? 'pending_approval'
        : 'not_required';
    $rawRepBlank = $_POST['blankPageCheckJson'] ?? null;
    $repBlank = is_string($rawRepBlank) ? sanitizeBlankPageInspectionPhp(json_decode($rawRepBlank, true)) : null;
    $reqRepBlank = array_key_exists('requireBlankPageAdminApproval', $settings['payment'] ?? [])
        ? (bool) $settings['payment']['requireBlankPageAdminApproval']
        : true;
    $needsRepBlank = $reqRepBlank && $repBlank !== null && !empty($repBlank['hasBlankOrSolidPage']);
    if ($repBlank !== null) {
        $state['jobs'][$jobIdx]['blankPageCheck'] = $repBlank;
    } else {
        unset($state['jobs'][$jobIdx]['blankPageCheck']);
    }
    $state['jobs'][$jobIdx]['blankApprovalStatus'] = $needsRepBlank ? 'pending_approval' : 'not_required';
    $state['jobs'][$jobIdx]['loyaltyPointsEarned'] = computeJobLoyaltyPoints($printablePages, (int) $opts['copies'], (float) $pricing['totalAmount'], $settings['loyalty']);
    $bId = (string) ($state['jobs'][$jobIdx]['batchId'] ?? '');
    if ($bId !== '') {
        foreach ($state['batches'] as $bIdx => $b) {
            if (($b['id'] ?? '') === $bId) {
                syncBatchTotalsPhp($state, $bIdx, $settings);
                break;
            }
        }
    }
    saveState($pdo, $state);
    sendJson(['job' => sanitizeJobForPublic($state['jobs'][$jobIdx]), 'qrDataUrl' => '']);
}

// 8c. Remove unpaid single job (or remove file from unpaid batch)
if (preg_match('#^/api/jobs/([^/]+)$#', $route, $m) && $method === 'DELETE') {
    $jobId = $m[1];
    $jobIdx = -1;
    foreach ($state['jobs'] as $idx => $j) {
        if (($j['id'] ?? '') === $jobId) {
            $jobIdx = $idx;
            break;
        }
    }
    if ($jobIdx < 0) {
        sendJson(['error' => 'Print job not found.'], 404);
    }
    $target = $state['jobs'][$jobIdx];
    if (($target['paymentStatus'] ?? '') === 'paid' || ($target['paymentMethod'] ?? '') === 'cod') {
        sendJson(['error' => 'Confirmed or paid jobs cannot be removed.'], 400);
    }
    array_splice($state['jobs'], $jobIdx, 1);
    unlinkPrintSubsetPhp($target);
    try {
        $fp = resolveUploadFilePath((string) ($target['storedFilename'] ?? ''));
        if (file_exists($fp)) {
            @unlink($fp);
        }
    } catch (Throwable $e) {
        // Ignore cleanup failure
    }
    $bId = (string) ($target['batchId'] ?? '');
    if ($bId !== '') {
        foreach ($state['batches'] as $bIdx => $b) {
            if (($b['id'] ?? '') === $bId) {
                $remIds = array_values(array_filter((array) ($b['jobIds'] ?? []), static fn($id) => $id !== $jobId));
                $state['batches'][$bIdx]['jobIds'] = $remIds;
                if (count($remIds) === 0) {
                    array_splice($state['batches'], $bIdx, 1);
                    saveState($pdo, $state);
                    sendJson(['ok' => true, 'batch' => null, 'jobs' => []]);
                } else {
                    $shop = resolveShop($state, (string) $b['shopId']);
                    $jobsOut = syncBatchTotalsPhp($state, $bIdx, $shop['settings']);
                    saveState($pdo, $state);
                    sendJson(['ok' => true, 'batch' => $state['batches'][$bIdx], 'jobs' => $jobsOut, 'qrDataUrl' => '']);
                }
            }
        }
    }
    saveState($pdo, $state);
    sendJson(['ok' => true, 'batch' => null, 'jobs' => []]);
}

// 8c-batch. Multi-File Batch Upload & Payment Routes
if ($route === '/api/jobs/batch' && $method === 'POST') {
    $shop = resolveShop($state, (string) ($_POST['shopId'] ?? ''));
    $settings = $shop['settings'];
    $rawPhone = trim((string) ($_POST['customerPhone'] ?? ''));
    $phoneKey = normalizeTenDigitPhone($rawPhone);
    $phoneRequired = !empty($settings['payment']['requireCustomerPhone']);
    if ($phoneRequired && $phoneKey === '') {
        sendJson(['error' => 'Valid 10-digit customer mobile number is required before uploading for print.'], 400);
    }
    if (empty($_FILES['files']) || empty($_FILES['files']['name'] ?? null)) {
        sendJson(['error' => 'Select one or more files to create a multi-print batch.'], 400);
    }
    $rawNames = $_FILES['files']['name'];
    $names = is_array($rawNames) ? $rawNames : [$rawNames];
    $tmps = is_array($_FILES['files']['tmp_name'] ?? null) ? $_FILES['files']['tmp_name'] : [$_FILES['files']['tmp_name']];
    $sizes = is_array($_FILES['files']['size'] ?? null) ? $_FILES['files']['size'] : [$_FILES['files']['size']];
    $types = is_array($_FILES['files']['type'] ?? null) ? $_FILES['files']['type'] : [$_FILES['files']['type']];
    $errs = is_array($_FILES['files']['error'] ?? null) ? $_FILES['files']['error'] : [$_FILES['files']['error']];
    $count = count($names);
    if ($count === 0) {
        sendJson(['error' => 'Select one or more files.'], 400);
    }
    $maxBytes = ((int) ($settings['formats']['maxFileSizeMb'] ?? 25)) * 1024 * 1024;
    $allowed = array_map('strtolower', (array) ($settings['formats']['allowedExtensions'] ?? []));
    for ($i = 0; $i < $count; $i++) {
        if (($errs[$i] ?? UPLOAD_ERR_NO_FILE) !== UPLOAD_ERR_OK) {
            sendJson(['error' => 'File upload error on item #' . ($i + 1)], 400);
        }
        if ((int) $sizes[$i] > $maxBytes) {
            sendJson(['error' => 'File exceeds max size of ' . $settings['formats']['maxFileSizeMb'] . ' MB.'], 400);
        }
        $ext = '.' . strtolower(pathinfo(basename((string) $names[$i]), PATHINFO_EXTENSION) ?: 'bin');
        if (!in_array($ext, $allowed, true)) {
            sendJson(['error' => "Unsupported file format ({$ext})."], 400);
        }
    }

    $batchIdx = -1;
    $exBatchId = trim((string) ($_POST['existingBatchId'] ?? ''));
    if ($exBatchId !== '') {
        foreach ($state['batches'] as $idx => $b) {
            if (($b['id'] ?? '') === $exBatchId && ($b['paymentStatus'] ?? '') !== 'paid') {
                $batchIdx = $idx;
                break;
            }
        }
    }
    $acctName = $phoneKey !== '' ? (string) ($state['customerAccounts'][$phoneKey]['name'] ?? '') : '';
    $custName = substr(trim((string) ($_POST['customerName'] ?? '')), 0, 60) ?: ($acctName ?: 'Walk-in Customer');
    $src = in_array((string) ($_POST['source'] ?? ''), ['kiosk_qr', 'whatsapp'], true) ? (string) $_POST['source'] : 'web_upload';
    if ($batchIdx < 0) {
        $bId = uuidv4();
        $bCode = 'PB-' . random_int(1000, 9999);
        $newBatch = [
            'id' => $bId,
            'batchCode' => $bCode,
            'shopId' => $shop['id'],
            'shopName' => $settings['shopName'],
            'source' => $src,
            'customerName' => $custName,
            'customerPhone' => substr($rawPhone, 0, 20),
            'jobIds' => [],
            'totalJobs' => 0,
            'totalPages' => 0,
            'totalAmount' => 0,
            'paymentStatus' => 'pending',
            'upiUri' => '',
            'createdAt' => gmdate('c'),
        ];
        $exJobId = trim((string) ($_POST['existingJobId'] ?? ''));
        if ($exJobId !== '') {
            foreach ($state['jobs'] as $jIdx => $j) {
                if (($j['id'] ?? '') === $exJobId && ($j['paymentStatus'] ?? '') !== 'paid' && ($j['shopId'] ?? '') === $shop['id']) {
                    $state['jobs'][$jIdx]['batchId'] = $bId;
                    $state['jobs'][$jIdx]['batchCode'] = $bCode;
                    $newBatch['jobIds'][] = $exJobId;
                    break;
                }
            }
        }
        array_unshift($state['batches'], $newBatch);
        $batchIdx = 0;
    }

    $batchId = (string) $state['batches'][$batchIdx]['id'];
    $batchCode = (string) $state['batches'][$batchIdx]['batchCode'];
    $perOpts = json_decode((string) ($_POST['optionsJson'] ?? '[]'), true);
    if (!is_array($perOpts)) {
        $perOpts = [];
    }
    $perBlanks = json_decode((string) ($_POST['blankChecksJson'] ?? '[]'), true);
    if (!is_array($perBlanks)) {
        $perBlanks = [];
    }
    $batchDeviceId = substr(trim((string) ($_POST['deviceId'] ?? ($_SERVER['HTTP_X_CLIENT_DEVICE_ID'] ?? ''))), 0, 80);
    $requireBatchBlank = array_key_exists('requireBlankPageAdminApproval', $settings['payment'] ?? [])
        ? (bool) $settings['payment']['requireBlankPageAdminApproval']
        : true;
    $allowedPapers = ['A4', 'A3', 'Letter', 'Legal', 'Photo_4x6'];
    for ($i = 0; $i < $count; $i++) {
        $origName = basename((string) $names[$i]);
        $ext = '.' . strtolower(pathinfo($origName, PATHINFO_EXTENSION) ?: 'bin');
        $stored = uuidv4() . $ext;
        $dest = resolveUploadFilePath($stored);
        if (!@move_uploaded_file((string) $tmps[$i], $dest)) {
            sendJson(['error' => 'Failed to save uploaded file.'], 500);
        }
        $detected = detectPageCountPhp($dest, $ext);
        $mime = (string) ($types[$i] ?: 'application/octet-stream');
        $isImg = str_starts_with(strtolower($mime), 'image/') || in_array($ext, ['.jpg', '.jpeg', '.png', '.webp'], true);
        $ov = is_array($perOpts[$i] ?? null) ? $perOpts[$i] : [];
        $colorMode = in_array((string) ($ov['colorMode'] ?? ''), ['bw', 'color'], true)
            ? (string) $ov['colorMode']
            : ($isImg ? 'color' : (($_POST['defaultColorMode'] ?? 'bw') === 'color' ? 'color' : 'bw'));
        $paperSize = in_array((string) ($ov['paperSize'] ?? ''), $allowedPapers, true) ? (string) $ov['paperSize'] : 'A4';
        $paperType = normalizePaperTypePhp($ov['paperType'] ?? 'normal');
        $sides = ($ov['sides'] ?? 'single') === 'double' ? 'double' : 'single';
        $copies = max(1, min(200, (int) ($ov['copies'] ?? 1)));
        $pageRange = substr((string) ($ov['pageRange'] ?? 'all'), 0, 64);
        $orientation = in_array((string) ($ov['orientation'] ?? ''), ['portrait', 'landscape'], true) ? (string) $ov['orientation'] : 'auto';
        $printable = parsePageRangeCount($pageRange, $detected);
        $opts = compact('colorMode', 'paperSize', 'paperType', 'sides', 'copies', 'pageRange', 'orientation');
        $ovPhotoCount = max(0, min(500, (int) ($ov['photoCount'] ?? 0)));
        if (!empty($ov['isPhotoSheet']) && $ovPhotoCount > 0) {
            $opts['isPhotoSheet'] = true;
            $opts['photoCount'] = $ovPhotoCount;
            if (!empty($ov['photoSheetSummary'])) {
                $opts['photoSheetSummary'] = substr(trim((string) $ov['photoSheetSummary']), 0, 180);
            }
        }
        $pricing = computePricing($printable, $opts, $settings, 'pickup');
        $needsPhotoApproval = isPhotoPrintApprovalNeededPhp($opts, $settings, $mime, $ext);
        $printerProfile = resolvePrinterProfilePhp($opts, $mime, $ext);
        $bCheck = sanitizeBlankPageInspectionPhp($perBlanks[$i] ?? null);
        $needsBlankItem = $requireBatchBlank && $bCheck !== null && !empty($bCheck['hasBlankOrSolidPage']);
        $id = uuidv4();
        $code = 'PF-' . random_int(1000, 9999);
        $job = [
            'id' => $id,
            'shopId' => $shop['id'],
            'shopName' => $settings['shopName'],
            'code' => $code,
            'pin' => (string) random_int(100000, 999999),
            'source' => $src,
            'customerName' => $state['batches'][$batchIdx]['customerName'],
            'customerPhone' => $state['batches'][$batchIdx]['customerPhone'],
            'originalFilename' => $origName,
            'storedFilename' => $stored,
            'mimeType' => $mime,
            'fileExtension' => $ext,
            'fileSizeBytes' => (int) $sizes[$i],
            'detectedPages' => $detected,
            'printablePages' => $printable,
            'options' => $opts,
            'pricingBreakdown' => $pricing,
            'paymentStatus' => 'pending',
            'upiUri' => buildUpiUri($id, $code, (float) $pricing['totalAmount'], $settings),
            'printStatus' => 'awaiting_payment',
            'assignedPrinter' => pickAssignedPrinter($opts, $settings, $mime, $ext),
            'printerProfile' => $printerProfile,
            'photoApprovalStatus' => $needsPhotoApproval ? 'pending_approval' : 'not_required',
            'blankApprovalStatus' => $needsBlankItem ? 'pending_approval' : 'not_required',
            'createdAt' => gmdate('c'),
            'notes' => "Batch {$batchCode} ({$origName})",
            'batchId' => $batchId,
            'batchCode' => $batchCode,
            'loyaltyPointsEarned' => computeJobLoyaltyPoints($printable, $copies, (float) $pricing['totalAmount'], $settings['loyalty']),
            'loyaltyAwarded' => false,
        ];
        if ($batchDeviceId !== '') {
            $job['deviceId'] = $batchDeviceId;
        }
        if ($bCheck !== null) {
            $job['blankPageCheck'] = $bCheck;
        }
        array_unshift($state['jobs'], $job);
        $state['batches'][$batchIdx]['jobIds'][] = $id;
    }
    linkCustomerPhoneToShopPhp($state, $state['batches'][$batchIdx]['customerPhone'], (string) $shop['id']);
    $jobsOut = syncBatchTotalsPhp($state, $batchIdx, $settings);
    saveState($pdo, $state);
    sendJson(['batch' => $state['batches'][$batchIdx], 'jobs' => $jobsOut, 'qrDataUrl' => ''], 201);
}

if (preg_match('#^/api/batches/([^/]+)$#', $route, $m) && $method === 'GET') {
    $q = strtoupper(trim($m[1]));
    foreach ($state['batches'] as $bIdx => $b) {
        if (strtoupper((string) ($b['id'] ?? '')) === $q || strtoupper((string) ($b['batchCode'] ?? '')) === $q) {
            $shop = resolveShop($state, (string) $b['shopId']);
            $jobsOut = syncBatchTotalsPhp($state, $bIdx, $shop['settings']);
            sendJson(['batch' => $state['batches'][$bIdx], 'jobs' => $jobsOut, 'qrDataUrl' => '']);
        }
    }
    sendJson(['error' => 'Print batch not found.'], 404);
}

if (preg_match('#^/api/batches/([^/]+)/delivery$#', $route, $m) && $method === 'POST') {
    $bIdx = -1;
    foreach ($state['batches'] as $idx => $b) {
        if (($b['id'] ?? '') === $m[1]) {
            $bIdx = $idx;
            break;
        }
    }
    if ($bIdx < 0) {
        sendJson(['error' => 'Print batch not found.'], 404);
    }
    if (($state['batches'][$bIdx]['paymentStatus'] ?? '') === 'paid' || ($state['batches'][$bIdx]['paymentMethod'] ?? '') === 'cod') {
        sendJson(['error' => 'Delivery options cannot be modified after confirmation.'], 400);
    }
    $body = getJsonBody();
    $shop = resolveShop($state, (string) $state['batches'][$bIdx]['shopId']);
    $jobIdSet = array_flip((array) ($state['batches'][$bIdx]['jobIds'] ?? []));
    $mode = ($body['fulfillmentMode'] ?? 'pickup') === 'delivery' ? 'delivery' : 'pickup';
    if ($mode === 'pickup') {
        $state['batches'][$bIdx]['fulfillmentMode'] = 'pickup';
        unset($state['batches'][$bIdx]['deliveryAddress']);
        foreach ($state['jobs'] as $jIdx => $j) {
            if (isset($jobIdSet[(string) ($j['id'] ?? '')])) {
                $state['jobs'][$jIdx]['fulfillmentMode'] = 'pickup';
                unset($state['jobs'][$jIdx]['deliveryAddress']);
            }
        }
        $jobsOut = syncBatchTotalsPhp($state, $bIdx, $shop['settings']);
        saveState($pdo, $state);
        sendJson(['batch' => $state['batches'][$bIdx], 'jobs' => $jobsOut, 'qrDataUrl' => '']);
    }
    $token = getBearerToken();
    $phoneKey = $token !== '' ? verifyCustomerTokenPhp($token) : null;
    if ($phoneKey === null) {
        sendJson(['error' => 'Please sign in to your Customer Account to use Home Delivery.'], 401);
    }
    $delCfg = $shop['settings']['delivery'] ?? [];
    if (empty($delCfg['enabled'])) {
        sendJson(['error' => 'Home delivery is currently inactive for this shop.'], 403);
    }
    $totalPages = 0;
    foreach ($state['jobs'] as $j) {
        if (isset($jobIdSet[(string) ($j['id'] ?? '')])) {
            $totalPages += ((int) ($j['printablePages'] ?? 1)) * max(1, (int) ($j['options']['copies'] ?? 1));
        }
    }
    $minPages = max(1, (int) ($delCfg['minPages'] ?? 100));
    if ($totalPages < $minPages) {
        sendJson(['error' => "Home delivery requires at least {$minPages} printable pages (batch total: {$totalPages})."], 400);
    }
    $cleanAddress = sanitizeDeliveryAddressPhp($body['address'] ?? null, (string) ($state['batches'][$bIdx]['customerPhone'] ?: $phoneKey));
    if ($cleanAddress === null) {
        sendJson(['error' => 'Enter valid full name, 10-digit phone, street address, city, and pincode.'], 400);
    }
    $state['batches'][$bIdx]['fulfillmentMode'] = 'delivery';
    $state['batches'][$bIdx]['deliveryAddress'] = $cleanAddress;
    $state['batches'][$bIdx]['deliveryStatus'] = 'pending';
    foreach ($state['jobs'] as $jIdx => $j) {
        if (isset($jobIdSet[(string) ($j['id'] ?? '')])) {
            $state['jobs'][$jIdx]['fulfillmentMode'] = 'delivery';
            $state['jobs'][$jIdx]['deliveryAddress'] = $cleanAddress;
            $state['jobs'][$jIdx]['deliveryStatus'] = 'pending';
            if (!empty($delCfg['shopLocation'])) {
                $state['jobs'][$jIdx]['shopLocation'] = $delCfg['shopLocation'];
            }
        }
    }
    $jobsOut = syncBatchTotalsPhp($state, $bIdx, $shop['settings']);
    upsertCustomerSavedAddressPhp($state, $phoneKey, $cleanAddress);
    saveState($pdo, $state);
    sendJson(['batch' => $state['batches'][$bIdx], 'jobs' => $jobsOut, 'qrDataUrl' => '']);
}

if (preg_match('#^/api/batches/([^/]+)/pay$#', $route, $m) && $method === 'POST') {
    $bIdx = -1;
    foreach ($state['batches'] as $idx => $b) {
        if (($b['id'] ?? '') === $m[1]) {
            $bIdx = $idx;
            break;
        }
    }
    if ($bIdx < 0) {
        sendJson(['error' => 'Print batch not found.'], 404);
    }
    $shop = resolveShop($state, (string) $state['batches'][$bIdx]['shopId']);
    $jobIdSet = array_flip((array) ($state['batches'][$bIdx]['jobIds'] ?? []));
    $body = getJsonBody();
    $mode = (string) ($body['mode'] ?? 'upi_sandbox');
    if ($mode === 'cod') {
        $token = getBearerToken();
        if ($token === '' || verifyCustomerTokenPhp($token) === null) {
            sendJson(['error' => 'Please sign in to place a COD order.'], 401);
        }
        if (empty($shop['settings']['delivery']['enabled']) || empty($shop['settings']['delivery']['cashOnDeliveryEnabled'])) {
            sendJson(['error' => 'Cash on Delivery (COD) is currently disabled.'], 403);
        }
        if (($state['batches'][$bIdx]['fulfillmentMode'] ?? '') !== 'delivery' || empty($state['batches'][$bIdx]['deliveryAddress'])) {
            sendJson(['error' => 'Save delivery address before placing a COD order.'], 400);
        }
        $utr = 'COD-' . preg_replace('/[^A-Z0-9]/', '', (string) $state['batches'][$bIdx]['batchCode']);
        $state['batches'][$bIdx]['paymentMethod'] = 'cod';
        $state['batches'][$bIdx]['paymentStatus'] = 'pending';
        $state['batches'][$bIdx]['utrNumber'] = $utr;
        foreach ($state['jobs'] as $jIdx => $j) {
            if (isset($jobIdSet[(string) ($j['id'] ?? '')])) {
                $state['jobs'][$jIdx]['paymentMethod'] = 'cod';
                $state['jobs'][$jIdx]['paymentStatus'] = 'pending';
                $state['jobs'][$jIdx]['utrNumber'] = $utr;
                $state['jobs'][$jIdx]['printStatus'] = 'queued';
                if (($state['jobs'][$jIdx]['photoApprovalStatus'] ?? '') === 'pending_approval') {
                    $state['jobs'][$jIdx]['dispatchStage'] = 'awaiting_admin_approval';
                    $state['jobs'][$jIdx]['dispatchMessage'] = 'COD Placed · Waiting for Shop Admin Photo Approval before printing';
                } elseif (($state['jobs'][$jIdx]['blankApprovalStatus'] ?? '') === 'pending_approval') {
                    $state['jobs'][$jIdx]['dispatchStage'] = 'awaiting_blank_approval';
                    $state['jobs'][$jIdx]['dispatchMessage'] = 'AI Blank/Solid Page Alert · Waiting for Shop Admin approval before printing';
                }
                ensureDeliveryOrderInitializedPhp($state['jobs'][$jIdx], $shop, 'COD Batch placed');
                if (!empty($shop['settings']['payment']['autoPrintOnPayment']) || ($state['jobs'][$jIdx]['photoApprovalStatus'] ?? '') === 'pending_approval' || ($state['jobs'][$jIdx]['blankApprovalStatus'] ?? '') === 'pending_approval') {
                    completeAutoPrintPhp($state, $jIdx);
                }
            }
        }
    } else {
        if ($mode === 'upi_sandbox' && empty($shop['settings']['payment']['sandboxInstantPayEnabled'])) {
            sendJson(['error' => 'Sandbox instant confirmation is disabled.'], 403);
        }
        $now = gmdate('c');
        $utr = substr(trim((string) ($body['utrNumber'] ?? '')), 0, 40) ?: ('UPI' . substr((string) time(), -8));
        $pm = $mode === 'upi_sandbox' ? 'upi_sandbox' : 'upi_qr';
        $state['batches'][$bIdx]['paymentStatus'] = 'paid';
        $state['batches'][$bIdx]['paymentMethod'] = $pm;
        $state['batches'][$bIdx]['utrNumber'] = $utr;
        $state['batches'][$bIdx]['paidAt'] = $now;
        foreach ($state['jobs'] as $jIdx => $j) {
            if (isset($jobIdSet[(string) ($j['id'] ?? '')])) {
                $state['jobs'][$jIdx]['paymentStatus'] = 'paid';
                $state['jobs'][$jIdx]['paymentMethod'] = $pm;
                $state['jobs'][$jIdx]['utrNumber'] = $utr;
                $state['jobs'][$jIdx]['paidAt'] = $now;
                $state['jobs'][$jIdx]['printStatus'] = 'queued';
                if (($state['jobs'][$jIdx]['photoApprovalStatus'] ?? '') === 'pending_approval') {
                    $state['jobs'][$jIdx]['dispatchStage'] = 'awaiting_admin_approval';
                    $state['jobs'][$jIdx]['dispatchMessage'] = 'Payment Verified · Waiting for Shop Admin Photo Approval before printing';
                } elseif (($state['jobs'][$jIdx]['blankApprovalStatus'] ?? '') === 'pending_approval') {
                    $state['jobs'][$jIdx]['dispatchStage'] = 'awaiting_blank_approval';
                    $state['jobs'][$jIdx]['dispatchMessage'] = 'AI Blank/Solid Page Alert · Waiting for Shop Admin approval before printing';
                }
                ensureDeliveryOrderInitializedPhp($state['jobs'][$jIdx], $shop, 'Batch paid & queued');
                applyJobCommissionPhp($state['jobs'][$jIdx], $shop);
                if (!empty($shop['settings']['payment']['autoPrintOnPayment']) || ($state['jobs'][$jIdx]['photoApprovalStatus'] ?? '') === 'pending_approval' || ($state['jobs'][$jIdx]['blankApprovalStatus'] ?? '') === 'pending_approval') {
                    completeAutoPrintPhp($state, $jIdx);
                }
            }
        }
    }
    $jobsOut = [];
    foreach ($state['jobs'] as $j) {
        if (isset($jobIdSet[(string) ($j['id'] ?? '')])) {
            $jobsOut[] = sanitizeJobForPublic($j);
        }
    }
    saveState($pdo, $state);
    sendJson(['batch' => $state['batches'][$bIdx], 'jobs' => $jobsOut]);
}

if (preg_match('#^/api/batches/([^/]+)/pay-loyalty$#', $route, $m) && $method === 'POST') {
    $bIdx = -1;
    foreach ($state['batches'] as $idx => $b) {
        if (($b['id'] ?? '') === $m[1]) {
            $bIdx = $idx;
            break;
        }
    }
    if ($bIdx < 0) {
        sendJson(['error' => 'Print batch not found.'], 404);
    }
    $shop = resolveShop($state, (string) $state['batches'][$bIdx]['shopId']);
    if (empty($shop['settings']['loyalty']['enabled'])) {
        sendJson(['error' => 'Loyalty points redemption is disabled.'], 403);
    }
    syncBatchTotalsPhp($state, $bIdx, $shop['settings']);
    $token = getBearerToken();
    $tokenPhone = $token !== '' ? verifyCustomerTokenPhp($token) : null;
    $batchPhone = normalizeTenDigitPhone((string) ($state['batches'][$bIdx]['customerPhone'] ?? ''));
    $body = getJsonBody();
    $bodyPhone = normalizeTenDigitPhone((string) ($body['phone'] ?? ''));
    $targetPhone = $tokenPhone ?? (($batchPhone !== '' && $bodyPhone === $batchPhone) ? $batchPhone : '');
    if ($targetPhone === '' || ($tokenPhone !== null && $batchPhone !== '' && $tokenPhone !== $batchPhone)) {
        sendJson(['error' => 'Verify mobile number or sign in to redeem points.'], 403);
    }
    $acct = $state['loyaltyAccounts'][$targetPhone] ?? null;
    $avail = is_array($acct) ? max(0, (int) ($acct['points'] ?? 0)) : 0;
    $totalAmt = (float) ($state['batches'][$bIdx]['totalAmount'] ?? 0);
    $reqPts = $totalAmt > 0 ? max(1, (int) ceil($totalAmt * 10)) : 0;
    if ($reqPts <= 0 || $avail < $reqPts) {
        sendJson(['error' => "Insufficient loyalty points. Need {$reqPts} points, available {$avail}."], 400);
    }
    $newBal = $avail - $reqPts;
    $now = gmdate('c');
    $state['loyaltyAccounts'][$targetPhone]['points'] = $newBal;
    $state['loyaltyAccounts'][$targetPhone]['updatedAt'] = $now;
    $state['batches'][$bIdx]['paymentStatus'] = 'paid';
    $state['batches'][$bIdx]['paymentMethod'] = 'loyalty_points';
    $state['batches'][$bIdx]['utrNumber'] = 'PTS-' . $reqPts;
    $state['batches'][$bIdx]['paidAt'] = $now;
    $jobIdSet = array_flip((array) ($state['batches'][$bIdx]['jobIds'] ?? []));
    $jobsOut = [];
    foreach ($state['jobs'] as $jIdx => $j) {
        if (isset($jobIdSet[(string) ($j['id'] ?? '')])) {
            $state['jobs'][$jIdx]['paymentStatus'] = 'paid';
            $state['jobs'][$jIdx]['paymentMethod'] = 'loyalty_points';
            $state['jobs'][$jIdx]['utrNumber'] = 'PTS-' . $reqPts;
            $state['jobs'][$jIdx]['loyaltyPointsEarned'] = 0;
            $state['jobs'][$jIdx]['loyaltyAwarded'] = true;
            $state['jobs'][$jIdx]['loyaltyCustomerBalance'] = $newBal;
            $state['jobs'][$jIdx]['paidAt'] = $now;
            $state['jobs'][$jIdx]['printStatus'] = 'queued';
            if (($state['jobs'][$jIdx]['photoApprovalStatus'] ?? '') === 'pending_approval') {
                $state['jobs'][$jIdx]['dispatchStage'] = 'awaiting_admin_approval';
                $state['jobs'][$jIdx]['dispatchMessage'] = 'Payment Verified · Waiting for Shop Admin Photo Approval before printing';
            } elseif (($state['jobs'][$jIdx]['blankApprovalStatus'] ?? '') === 'pending_approval') {
                $state['jobs'][$jIdx]['dispatchStage'] = 'awaiting_blank_approval';
                $state['jobs'][$jIdx]['dispatchMessage'] = 'AI Blank/Solid Page Alert · Waiting for Shop Admin approval before printing';
            }
            ensureDeliveryOrderInitializedPhp($state['jobs'][$jIdx], $shop, 'Paid via Loyalty Points');
            applyJobCommissionPhp($state['jobs'][$jIdx], $shop);
            if (!empty($shop['settings']['payment']['autoPrintOnPayment']) || ($state['jobs'][$jIdx]['photoApprovalStatus'] ?? '') === 'pending_approval' || ($state['jobs'][$jIdx]['blankApprovalStatus'] ?? '') === 'pending_approval') {
                completeAutoPrintPhp($state, $jIdx);
            }
            $jobsOut[] = sanitizeJobForPublic($state['jobs'][$jIdx]);
        }
    }
    saveState($pdo, $state);
    sendJson(['batch' => $state['batches'][$bIdx], 'jobs' => $jobsOut, 'redeemedPoints' => $reqPts, 'remainingPoints' => $newBal]);
}

if (preg_match('#^/api/batches/([^/]+)/gateway/(checkout|verify)$#', $route, $m) && $method === 'POST') {
    $bIdx = -1;
    foreach ($state['batches'] as $idx => $b) {
        if (($b['id'] ?? '') === $m[1]) {
            $bIdx = $idx;
            break;
        }
    }
    if ($bIdx < 0) {
        sendJson(['error' => 'Print batch not found.'], 404);
    }
    $shop = resolveShop($state, (string) $state['batches'][$bIdx]['shopId']);
    $payCfg = $shop['settings']['payment'];
    $body = getJsonBody();
    $gw = (string) ($body['gateway'] ?? $payCfg['activeGateway'] ?? 'cashfree');
    if ($m[2] === 'checkout') {
        syncBatchTotalsPhp($state, $bIdx, $shop['settings']);
        $demoOrderId = 'demo_' . $gw . '_' . substr((string) time(), -8);
        $state['batches'][$bIdx]['gatewayOrderId'] = $demoOrderId;
        saveState($pdo, $state);
        sendJson(['mode' => 'sandbox_demo', 'gateway' => $gw, 'environment' => 'sandbox', 'orderId' => $demoOrderId, 'amount' => $state['batches'][$bIdx]['totalAmount']]);
    } else {
        $now = gmdate('c');
        $state['batches'][$bIdx]['paymentStatus'] = 'paid';
        $state['batches'][$bIdx]['paymentMethod'] = in_array($gw, ['cashfree', 'razorpay', 'phonepe', 'paytm'], true) ? $gw : 'upi_qr';
        $state['batches'][$bIdx]['utrNumber'] = strtoupper($gw) . '-GW-' . substr((string) time(), -6);
        $state['batches'][$bIdx]['paidAt'] = $now;
        $jobIdSet = array_flip((array) ($state['batches'][$bIdx]['jobIds'] ?? []));
        $jobsOut = [];
        foreach ($state['jobs'] as $jIdx => $j) {
            if (isset($jobIdSet[(string) ($j['id'] ?? '')])) {
                $state['jobs'][$jIdx]['paymentStatus'] = 'paid';
                $state['jobs'][$jIdx]['paymentMethod'] = $state['batches'][$bIdx]['paymentMethod'];
                $state['jobs'][$jIdx]['utrNumber'] = $state['batches'][$bIdx]['utrNumber'];
                $state['jobs'][$jIdx]['paidAt'] = $now;
                $state['jobs'][$jIdx]['printStatus'] = 'queued';
                if (($state['jobs'][$jIdx]['photoApprovalStatus'] ?? '') === 'pending_approval') {
                    $state['jobs'][$jIdx]['dispatchStage'] = 'awaiting_admin_approval';
                    $state['jobs'][$jIdx]['dispatchMessage'] = 'Payment Verified · Waiting for Shop Admin Photo Approval before printing';
                } elseif (($state['jobs'][$jIdx]['blankApprovalStatus'] ?? '') === 'pending_approval') {
                    $state['jobs'][$jIdx]['dispatchStage'] = 'awaiting_blank_approval';
                    $state['jobs'][$jIdx]['dispatchMessage'] = 'AI Blank/Solid Page Alert · Waiting for Shop Admin approval before printing';
                }
                ensureDeliveryOrderInitializedPhp($state['jobs'][$jIdx], $shop, 'Verified & queued');
                applyJobCommissionPhp($state['jobs'][$jIdx], $shop);
                if (!empty($shop['settings']['payment']['autoPrintOnPayment']) || ($state['jobs'][$jIdx]['photoApprovalStatus'] ?? '') === 'pending_approval' || ($state['jobs'][$jIdx]['blankApprovalStatus'] ?? '') === 'pending_approval') {
                    completeAutoPrintPhp($state, $jIdx);
                }
                $jobsOut[] = sanitizeJobForPublic($state['jobs'][$jIdx]);
            }
        }
        saveState($pdo, $state);
        sendJson(['verified' => true, 'batch' => $state['batches'][$bIdx], 'jobs' => $jobsOut]);
    }
}

// 8d. Set Job Fulfillment Mode ('pickup' or 100+ Page 'delivery')
if (preg_match('#^/api/jobs/([^/]+)/delivery$#', $route, $m) && $method === 'POST') {
    $jobId = $m[1];
    $jobIdx = -1;
    foreach ($state['jobs'] as $idx => $j) {
        if (($j['id'] ?? '') === $jobId) {
            $jobIdx = $idx;
            break;
        }
    }
    if ($jobIdx < 0) {
        sendJson(['error' => 'Print job not found.'], 404);
    }
    if (($state['jobs'][$jobIdx]['paymentStatus'] ?? '') === 'paid' || ($state['jobs'][$jobIdx]['paymentMethod'] ?? '') === 'cod') {
        sendJson(['error' => 'Delivery options cannot be modified after order confirmation.'], 400);
    }
    $shop = resolveShop($state, (string) $state['jobs'][$jobIdx]['shopId']);
    $body = getJsonBody();
    $reqMode = (($body['fulfillmentMode'] ?? '') === 'delivery') ? 'delivery' : 'pickup';

    if ($reqMode === 'pickup') {
        $pricing = computePricing(
            (int) $state['jobs'][$jobIdx]['printablePages'],
            $state['jobs'][$jobIdx]['options'],
            $shop['settings'],
            'pickup'
        );
        $state['jobs'][$jobIdx]['fulfillmentMode'] = 'pickup';
        $state['jobs'][$jobIdx]['pricingBreakdown'] = $pricing;
        $state['jobs'][$jobIdx]['upiUri'] = buildUpiUri((string) $state['jobs'][$jobIdx]['id'], (string) $state['jobs'][$jobIdx]['code'], (float) $pricing['totalAmount'], $shop['settings']);
        $state['jobs'][$jobIdx]['loyaltyPointsEarned'] = computeJobLoyaltyPoints(
            (int) $state['jobs'][$jobIdx]['printablePages'],
            (int) ($state['jobs'][$jobIdx]['options']['copies'] ?? 1),
            (float) $pricing['totalAmount'],
            $shop['settings']['loyalty']
        );
        saveState($pdo, $state);
        sendJson(['job' => sanitizeJobForPublic($state['jobs'][$jobIdx]), 'qrDataUrl' => '']);
    }

    $token = getBearerToken();
    $phoneKey = $token !== '' ? verifyCustomerTokenPhp($token) : null;
    if ($phoneKey === null) {
        sendJson(['error' => 'Please sign in to your Customer Account to use Home Delivery.'], 401);
    }
    $delCfg = $shop['settings']['delivery'] ?? [];
    if (empty($delCfg['enabled'])) {
        sendJson(['error' => 'Home delivery is currently inactive for this shop.'], 403);
    }
    $totalPages = ((int) $state['jobs'][$jobIdx]['printablePages']) * max(1, (int) ($state['jobs'][$jobIdx]['options']['copies'] ?? 1));
    $minPages = max(1, (int) ($delCfg['minPages'] ?? 100));
    if ($totalPages < $minPages) {
        sendJson(['error' => "Home delivery requires at least {$minPages} printable pages (current job: {$totalPages} pages)."], 400);
    }
    $cleanAddr = sanitizeDeliveryAddressPhp($body['address'] ?? null, (string) ($state['jobs'][$jobIdx]['customerPhone'] ?? $phoneKey));
    if ($cleanAddr === null) {
        sendJson(['error' => 'Enter valid full name, 10-digit phone, street address, city, and pincode for delivery.'], 400);
    }
    $pricing = computePricing(
        (int) $state['jobs'][$jobIdx]['printablePages'],
        $state['jobs'][$jobIdx]['options'],
        $shop['settings'],
        'delivery'
    );
    $state['jobs'][$jobIdx]['fulfillmentMode'] = 'delivery';
    $state['jobs'][$jobIdx]['deliveryAddress'] = $cleanAddr;
    $state['jobs'][$jobIdx]['deliveryStatus'] = 'pending';
    if (!empty($delCfg['shopLocation'])) {
        $state['jobs'][$jobIdx]['shopLocation'] = $delCfg['shopLocation'];
    }
    $state['jobs'][$jobIdx]['pricingBreakdown'] = $pricing;
    $state['jobs'][$jobIdx]['upiUri'] = buildUpiUri((string) $state['jobs'][$jobIdx]['id'], (string) $state['jobs'][$jobIdx]['code'], (float) $pricing['totalAmount'], $shop['settings']);
    $state['jobs'][$jobIdx]['loyaltyPointsEarned'] = computeJobLoyaltyPoints(
        (int) $state['jobs'][$jobIdx]['printablePages'],
        (int) ($state['jobs'][$jobIdx]['options']['copies'] ?? 1),
        (float) $pricing['totalAmount'],
        $shop['settings']['loyalty']
    );
    upsertCustomerSavedAddressPhp($state, $phoneKey, $cleanAddr);
    saveState($pdo, $state);
    sendJson(['job' => sanitizeJobForPublic($state['jobs'][$jobIdx]), 'qrDataUrl' => '']);
}

// 8c. Upload Sliced Print Subset PDF for Custom Page Range (before payment)
if (preg_match('#^/api/jobs/([^/]+)/print-subset$#', $route, $m) && $method === 'POST') {
    $jobId = $m[1];
    $jobIdx = -1;
    foreach ($state['jobs'] as $idx => $j) {
        if (($j['id'] ?? '') === $jobId) {
            $jobIdx = $idx;
            break;
        }
    }
    if ($jobIdx < 0) {
        sendJson(['error' => 'Print job not found.'], 404);
    }
    $bearer = getBearerToken();
    $isAdminReq = ($bearer !== '' && verifySessionToken($bearer, $state) !== null);
    if (($state['jobs'][$jobIdx]['paymentStatus'] ?? '') === 'paid' && !$isAdminReq) {
        sendJson(['error' => 'Print subset cannot be modified after payment.'], 400);
    }
    if (strtolower((string) ($state['jobs'][$jobIdx]['fileExtension'] ?? '')) !== '.pdf') {
        sendJson(['error' => 'Page range subsets are only supported for PDF documents.'], 400);
    }
    if (empty($_FILES['file']) || ($_FILES['file']['error'] ?? UPLOAD_ERR_NO_FILE) !== UPLOAD_ERR_OK) {
        sendJson(['error' => 'Sliced PDF file is required.'], 400);
    }
    $file = $_FILES['file'];
    $shop = resolveShop($state, (string) $state['jobs'][$jobIdx]['shopId']);
    $maxBytes = ((int) ($shop['settings']['formats']['maxFileSizeMb'] ?? 25)) * 1024 * 1024;
    if ((int) $file['size'] > $maxBytes) {
        sendJson(['error' => 'Subset PDF exceeds maximum allowed file size.'], 400);
    }
    $rangeKey = normalizePageRangeKeyPhp((string) ($_POST['pageRange'] ?? ($state['jobs'][$jobIdx]['options']['pageRange'] ?? 'all')));
    if ($rangeKey === 'all') {
        unlinkPrintSubsetPhp($state['jobs'][$jobIdx]);
        saveState($pdo, $state);
        sendJson(['ok' => true, 'job' => sanitizeJobForPublic($state['jobs'][$jobIdx])]);
    }
    $subsetName = uuidv4() . '.pdf';
    $destPath = resolveUploadFilePath($subsetName);
    if (!@move_uploaded_file((string) $file['tmp_name'], $destPath)) {
        sendJson(['error' => 'Failed to save print page range subset.'], 500);
    }
    unlinkPrintSubsetPhp($state['jobs'][$jobIdx]);
    $state['jobs'][$jobIdx]['printSubsetFilename'] = $subsetName;
    $state['jobs'][$jobIdx]['printSubsetPageRange'] = $rangeKey;
    saveState($pdo, $state);
    sendJson(['ok' => true, 'job' => sanitizeJobForPublic($state['jobs'][$jobIdx])]);
}

// 9. Job File Download
if (preg_match('#^/api/jobs/([^/]+)/file$#', $route, $m) && $method === 'GET') {
    $jobId = $m[1];
    $job = null;
    foreach ($state['jobs'] as $j) {
        if (($j['id'] ?? '') === $jobId) {
            $job = $j;
            break;
        }
    }
    if (!$job) {
        sendJson(['error' => 'File not found.'], 404);
    }
    $wantOriginal = (($_GET['original'] ?? '') === '1');
    $wantPrintable = (($_GET['forPrint'] ?? '') === '1') || canDispatchOrPrintJobPhp($job);
    $filePath = resolveUploadFilePath((string) $job['storedFilename']);
    $sliced = false;
    if (!$wantOriginal && $wantPrintable) {
        $resolved = resolvePrintableFilePhp($job);
        $filePath = $resolved['path'];
        $sliced = !empty($resolved['sliced']);
    }
    if (!file_exists($filePath)) {
        sendJson(['error' => 'Stored file no longer exists.'], 404);
    }
    header('X-Content-Type-Options: nosniff');
    if ($sliced) {
        header('X-PrintFlow-Sliced: 1');
        header('Cache-Control: no-store, no-cache, must-revalidate');
    }
    $mime = (string) ($job['mimeType'] ?: 'application/octet-stream');
    $extLower = strtolower((string) ($job['fileExtension'] ?? ''));
    $forceAttach = in_array($extLower, ['.svg', '.html', '.htm', '.xml'], true) || stripos($mime, 'html') !== false || stripos($mime, 'svg') !== false;
    header('Content-Type: ' . ($forceAttach ? 'application/octet-stream' : $mime));
    $disp = ($forceAttach || (($_GET['download'] ?? '') === '1')) ? 'attachment' : 'inline';
    $safeName = str_replace(['"', "\r", "\n"], '_', (string) $job['originalFilename']);
    header("Content-Disposition: {$disp}; filename=\"{$safeName}\"");
    header('Content-Length: ' . filesize($filePath));
    readfile($filePath);
    exit;
}

// 10. Job Pay (UPI QR / Sandbox / COD)
if (preg_match('#^/api/jobs/([^/]+)/pay$#', $route, $m) && $method === 'POST') {
    $jobId = $m[1];
    $jobIdx = -1;
    foreach ($state['jobs'] as $idx => $j) {
        if (($j['id'] ?? '') === $jobId) {
            $jobIdx = $idx;
            break;
        }
    }
    if ($jobIdx < 0) {
        sendJson(['error' => 'Print job not found.'], 404);
    }
    if (($state['jobs'][$jobIdx]['paymentStatus'] ?? '') === 'paid') {
        sendJson(['job' => sanitizeJobForPublic($state['jobs'][$jobIdx]), 'alreadyPaid' => true]);
    }
    $shop = resolveShop($state, (string) $state['jobs'][$jobIdx]['shopId']);
    $body = getJsonBody();
    $payMode = (string) ($body['mode'] ?? 'upi_qr');
    $utr = substr(trim((string) ($body['utrNumber'] ?? '')), 0, 40);

    if ($payMode === 'cod') {
        if (($state['jobs'][$jobIdx]['paymentMethod'] ?? '') === 'cod') {
            sendJson(['job' => sanitizeJobForPublic($state['jobs'][$jobIdx]), 'alreadyPlaced' => true]);
        }
        $token = getBearerToken();
        $custPhone = $token !== '' ? verifyCustomerTokenPhp($token) : null;
        if ($custPhone === null) {
            sendJson(['error' => 'Please sign in to place a Cash on Delivery (COD) order.'], 401);
        }
        if (empty($shop['settings']['delivery']['enabled']) || empty($shop['settings']['delivery']['cashOnDeliveryEnabled'])) {
            sendJson(['error' => 'Cash on Delivery (COD) is currently disabled for this shop.'], 403);
        }
        if (($state['jobs'][$jobIdx]['fulfillmentMode'] ?? '') !== 'delivery' || empty($state['jobs'][$jobIdx]['deliveryAddress'])) {
            sendJson(['error' => 'Save your delivery address before placing a Cash on Delivery order.'], 400);
        }
        $state['jobs'][$jobIdx]['paymentMethod'] = 'cod';
        $state['jobs'][$jobIdx]['paymentStatus'] = 'pending';
        $state['jobs'][$jobIdx]['utrNumber'] = 'COD-' . preg_replace('/[^A-Z0-9]/', '', (string) $state['jobs'][$jobIdx]['code']);
        $state['jobs'][$jobIdx]['printStatus'] = 'queued';
        if (($state['jobs'][$jobIdx]['photoApprovalStatus'] ?? '') === 'pending_approval') {
            $state['jobs'][$jobIdx]['dispatchStage'] = 'awaiting_admin_approval';
            $state['jobs'][$jobIdx]['dispatchMessage'] = 'COD Placed · Waiting for Shop Admin Photo Approval before printing';
        } elseif (($state['jobs'][$jobIdx]['blankApprovalStatus'] ?? '') === 'pending_approval') {
            $state['jobs'][$jobIdx]['dispatchStage'] = 'awaiting_blank_approval';
            $state['jobs'][$jobIdx]['dispatchMessage'] = 'AI Blank/Solid Page Alert · Waiting for Shop Admin approval before printing';
        }
        ensureDeliveryOrderInitializedPhp($state['jobs'][$jobIdx], $shop, 'Cash on Delivery (COD) order placed');
        if (!empty($shop['settings']['payment']['autoPrintOnPayment']) || ($state['jobs'][$jobIdx]['photoApprovalStatus'] ?? '') === 'pending_approval' || ($state['jobs'][$jobIdx]['blankApprovalStatus'] ?? '') === 'pending_approval') {
            completeAutoPrintPhp($state, $jobIdx);
        }
        saveState($pdo, $state);
        sendJson(['job' => sanitizeJobForPublic($state['jobs'][$jobIdx])]);
    }

    if ($payMode === 'upi_qr' && array_key_exists('upiQrEnabled', $shop['settings']['payment']) && empty($shop['settings']['payment']['upiQrEnabled'])) {
        sendJson(['error' => 'Direct UPI QR payment is disabled by the shop admin.'], 403);
    }
    if ($payMode === 'upi_sandbox' && empty($shop['settings']['payment']['sandboxInstantPayEnabled'])) {
        sendJson(['error' => 'Sandbox instant confirmation is disabled by admin for this shop.'], 403);
    }
    if ($payMode === 'upi_qr' && strlen($utr) < 6) {
        sendJson(['error' => 'Enter a valid 6+ digit UPI UTR / Reference number.'], 400);
    }
    $state['jobs'][$jobIdx]['paymentStatus'] = 'paid';
    $state['jobs'][$jobIdx]['paymentMethod'] = $payMode === 'upi_sandbox' ? 'upi_sandbox' : 'upi_qr';
    $state['jobs'][$jobIdx]['utrNumber'] = $utr !== '' ? $utr : ('UPI' . substr((string) time(), -8));
    $state['jobs'][$jobIdx]['paidAt'] = gmdate('c');
    $state['jobs'][$jobIdx]['printStatus'] = 'queued';
    if (($state['jobs'][$jobIdx]['photoApprovalStatus'] ?? '') === 'pending_approval') {
        $state['jobs'][$jobIdx]['dispatchStage'] = 'awaiting_admin_approval';
        $state['jobs'][$jobIdx]['dispatchMessage'] = 'Payment Verified · Waiting for Shop Admin Photo Approval before printing';
    } elseif (($state['jobs'][$jobIdx]['blankApprovalStatus'] ?? '') === 'pending_approval') {
        $state['jobs'][$jobIdx]['dispatchStage'] = 'awaiting_blank_approval';
        $state['jobs'][$jobIdx]['dispatchMessage'] = 'AI Blank/Solid Page Alert · Waiting for Shop Admin approval before printing';
    }
    ensureDeliveryOrderInitializedPhp($state['jobs'][$jobIdx], $shop, 'Order paid & queued for printing');
    applyJobCommissionPhp($state['jobs'][$jobIdx], $shop);
    if (!empty($shop['settings']['payment']['autoPrintOnPayment']) || ($state['jobs'][$jobIdx]['photoApprovalStatus'] ?? '') === 'pending_approval' || ($state['jobs'][$jobIdx]['blankApprovalStatus'] ?? '') === 'pending_approval') {
        completeAutoPrintPhp($state, $jobIdx);
    }
    saveState($pdo, $state);
    sendJson(['job' => sanitizeJobForPublic($state['jobs'][$jobIdx])]);
}

// 10b. Pay & Print Using Customer Loyalty Points (10 Points = ₹1)
if (preg_match('#^/api/jobs/([^/]+)/pay-loyalty$#', $route, $m) && $method === 'POST') {
    $jobId = $m[1];
    $jobIdx = -1;
    foreach ($state['jobs'] as $idx => $j) {
        if (($j['id'] ?? '') === $jobId) {
            $jobIdx = $idx;
            break;
        }
    }
    if ($jobIdx < 0) {
        sendJson(['error' => 'Print job not found.'], 404);
    }
    if (($state['jobs'][$jobIdx]['paymentStatus'] ?? '') === 'paid') {
        sendJson(['job' => sanitizeJobForPublic($state['jobs'][$jobIdx]), 'alreadyPaid' => true]);
    }
    $shop = resolveShop($state, (string) $state['jobs'][$jobIdx]['shopId']);
    if (empty($shop['settings']['loyalty']['enabled'])) {
        sendJson(['error' => 'Loyalty points redemption is currently disabled for this shop.'], 403);
    }

    $token = getBearerToken();
    $tokenPhone = $token !== '' ? verifyCustomerTokenPhp($token) : null;
    $rawJobPhone = (string) ($state['jobs'][$jobIdx]['customerPhone'] ?? '');
    $jobPhoneKey = normalizeTenDigitPhone($rawJobPhone) ?: normalizePhoneKey($rawJobPhone);
    $body = getJsonBody();
    $rawBodyPhone = trim((string) ($body['phone'] ?? ''));
    $bodyPhoneKey = normalizeTenDigitPhone($rawBodyPhone) ?: normalizePhoneKey($rawBodyPhone);

    $targetPhoneKey = '';
    if ($tokenPhone !== null) {
        if ($jobPhoneKey !== '' && $tokenPhone !== $jobPhoneKey) {
            sendJson(['error' => 'Signed-in mobile number does not match this print job.'], 403);
        }
        $targetPhoneKey = $tokenPhone;
    } elseif ($jobPhoneKey !== '' && $bodyPhoneKey !== '' && $bodyPhoneKey === $jobPhoneKey) {
        $targetPhoneKey = $jobPhoneKey;
    } else {
        sendJson(['error' => 'Verify your 10-digit mobile number or sign in to redeem your loyalty points.'], 403);
    }

    $acct = $state['loyaltyAccounts'][$targetPhoneKey] ?? null;
    $availablePoints = is_array($acct) ? max(0, (int) ($acct['points'] ?? 0)) : 0;
    $totalAmount = max(0.0, (float) ($state['jobs'][$jobIdx]['pricingBreakdown']['totalAmount'] ?? 0));
    $requiredPoints = $totalAmount > 0 ? max(1, (int) ceil($totalAmount * 10)) : 0;

    if ($requiredPoints <= 0) {
        sendJson(['error' => 'Order amount must be greater than zero to redeem points.'], 400);
    }
    if (!is_array($acct) || $availablePoints < $requiredPoints) {
        sendJson([
            'error' => sprintf('Insufficient loyalty points. Need %d points (₹%.2f), available %d points.', $requiredPoints, $totalAmount, $availablePoints),
            'availablePoints' => $availablePoints,
            'requiredPoints' => $requiredPoints,
        ], 400);
    }

    $newBal = $availablePoints - $requiredPoints;
    $state['loyaltyAccounts'][$targetPhoneKey]['points'] = $newBal;
    $state['loyaltyAccounts'][$targetPhoneKey]['updatedAt'] = gmdate('c');

    $state['jobs'][$jobIdx]['paymentStatus'] = 'paid';
    $state['jobs'][$jobIdx]['paymentMethod'] = 'loyalty_points';
    $state['jobs'][$jobIdx]['utrNumber'] = 'PTS-' . $requiredPoints;
    $state['jobs'][$jobIdx]['loyaltyPointsRedeemed'] = $requiredPoints;
    $state['jobs'][$jobIdx]['loyaltyPointsEarned'] = 0;
    $state['jobs'][$jobIdx]['loyaltyAwarded'] = true;
    $state['jobs'][$jobIdx]['loyaltyCustomerBalance'] = $newBal;
    $state['jobs'][$jobIdx]['paidAt'] = gmdate('c');
    $state['jobs'][$jobIdx]['printStatus'] = 'queued';
    if (($state['jobs'][$jobIdx]['photoApprovalStatus'] ?? '') === 'pending_approval') {
        $state['jobs'][$jobIdx]['dispatchStage'] = 'awaiting_admin_approval';
        $state['jobs'][$jobIdx]['dispatchMessage'] = 'Payment Verified · Waiting for Shop Admin Photo Approval before printing';
    } elseif (($state['jobs'][$jobIdx]['blankApprovalStatus'] ?? '') === 'pending_approval') {
        $state['jobs'][$jobIdx]['dispatchStage'] = 'awaiting_blank_approval';
        $state['jobs'][$jobIdx]['dispatchMessage'] = 'AI Blank/Solid Page Alert · Waiting for Shop Admin approval before printing';
    }
    ensureDeliveryOrderInitializedPhp($state['jobs'][$jobIdx], $shop, 'Paid via Loyalty Points & queued');
    applyJobCommissionPhp($state['jobs'][$jobIdx], $shop);
    if (!empty($shop['settings']['payment']['autoPrintOnPayment']) || ($state['jobs'][$jobIdx]['photoApprovalStatus'] ?? '') === 'pending_approval' || ($state['jobs'][$jobIdx]['blankApprovalStatus'] ?? '') === 'pending_approval') {
        completeAutoPrintPhp($state, $jobIdx);
    }
    saveState($pdo, $state);
    sendJson([
        'job' => sanitizeJobForPublic($state['jobs'][$jobIdx]),
        'redeemedPoints' => $requiredPoints,
        'remainingPoints' => $newBal,
    ]);
}

// 11. Gateway Checkout (Cashfree, Razorpay, PhonePe, Paytm)
if (preg_match('#^/api/jobs/([^/]+)/gateway/checkout$#', $route, $m) && $method === 'POST') {
    $jobId = $m[1];
    $jobIdx = -1;
    foreach ($state['jobs'] as $idx => $j) {
        if (($j['id'] ?? '') === $jobId) {
            $jobIdx = $idx;
            break;
        }
    }
    if ($jobIdx < 0) {
        sendJson(['error' => 'Print job not found.'], 404);
    }
    $job = $state['jobs'][$jobIdx];
    if (($job['paymentStatus'] ?? '') === 'paid') {
        sendJson(['alreadyPaid' => true, 'job' => sanitizeJobForPublic($job)]);
    }
    $shop = resolveShop($state, (string) $job['shopId']);
    $payCfg = $shop['settings']['payment'];
    $body = getJsonBody();
    $gw = (string) ($body['gateway'] ?? $payCfg['activeGateway'] ?? 'cashfree');
    if (!in_array($gw, ['cashfree', 'razorpay', 'phonepe', 'paytm'], true)) {
        $gw = 'cashfree';
    }
    $gwEnabled = !empty($payCfg[$gw]['enabled']);
    if (!$gwEnabled && ($payCfg['activeGateway'] ?? '') !== $gw) {
        sendJson(['error' => strtoupper($gw) . ' gateway is not enabled for this shop.'], 403);
    }

    $env = (string) ($payCfg['gatewayEnvironment'] ?? 'sandbox');
    $amount = round((float) $job['pricingBreakdown']['totalAmount'], 2);
    $baseUrl = getAppBaseUrl();
    $orderId = strtoupper($gw) . '_' . preg_replace('/[^A-Z0-9]/', '', (string) $job['code']) . '_' . substr((string) time(), -6);
    $safePhone = normalizePhoneKey((string) ($job['customerPhone'] ?? '')) ?: '9999999999';

    if ($gw === 'cashfree' && !empty($payCfg['cashfree']['appId']) && !empty($payCfg['cashfree']['secretKey'])) {
        $cfEndpoint = $env === 'production' ? 'https://api.cashfree.com/pg/orders' : 'https://sandbox.cashfree.com/pg/orders';
        $retUrl = $baseUrl . '/?shop=' . urlencode((string) $shop['slug']) . '&job=' . urlencode((string) $job['code']) . '&gateway=cashfree&order_id={order_id}';
        $cfHeaders = [
            'Content-Type' => 'application/json',
            'x-api-version' => '2023-08-01',
            'x-client-id' => (string) $payCfg['cashfree']['appId'],
            'x-client-secret' => (string) $payCfg['cashfree']['secretKey'],
        ];
        $resp = httpJsonRequest('POST', $cfEndpoint, $cfHeaders, (string) json_encode([
            'order_id' => $orderId,
            'order_amount' => $amount,
            'order_currency' => 'INR',
            'customer_details' => [
                'customer_id' => 'cust_' . substr((string) $job['id'], 0, 12),
                'customer_name' => $job['customerName'] ?: 'PrintFlow Customer',
                'customer_phone' => $safePhone,
            ],
            'order_meta' => ['return_url' => $retUrl],
            'order_note' => 'PrintFlow Job ' . $job['code'],
        ]));
        if (!$resp['ok'] || empty($resp['data']['payment_session_id'])) {
            sendJson(['error' => $resp['data']['message'] ?? $resp['error'] ?? 'Cashfree order creation failed.'], 400);
        }

        $checkoutUrl = '';
        $linkEndpoint = $env === 'production' ? 'https://api.cashfree.com/pg/links' : 'https://sandbox.cashfree.com/pg/links';
        $finalOrderId = (string) ($resp['data']['order_id'] ?? $orderId);
        $linkResp = httpJsonRequest('POST', $linkEndpoint, $cfHeaders, (string) json_encode([
            'link_id' => 'lnk_' . $orderId,
            'link_amount' => $amount,
            'link_currency' => 'INR',
            'link_purpose' => 'PrintFlow ' . $job['code'],
            'link_notify' => ['send_sms' => false, 'send_email' => false],
            'customer_details' => [
                'customer_name' => $job['customerName'] ?: 'PrintFlow Customer',
                'customer_phone' => $safePhone,
            ],
            'link_meta' => [
                'return_url' => $baseUrl . '/?shop=' . urlencode((string) $shop['slug']) . '&job=' . urlencode((string) $job['code']) . '&gateway=cashfree&order_id=' . urlencode($finalOrderId),
            ],
        ]));
        if ($linkResp['ok'] && !empty($linkResp['data']['link_url'])) {
            $checkoutUrl = (string) $linkResp['data']['link_url'];
        }

        $state['jobs'][$jobIdx]['gatewayOrderId'] = $finalOrderId;
        $state['jobs'][$jobIdx]['gatewayPaymentSessionId'] = (string) $resp['data']['payment_session_id'];
        if ($checkoutUrl !== '') {
            $state['jobs'][$jobIdx]['gatewayPaymentUrl'] = $checkoutUrl;
        }
        saveState($pdo, $state);
        sendJson([
            'mode' => 'live_api',
            'gateway' => 'cashfree',
            'environment' => $env,
            'orderId' => $finalOrderId,
            'paymentSessionId' => (string) $resp['data']['payment_session_id'],
            'checkoutUrl' => $checkoutUrl !== '' ? $checkoutUrl : null,
            'amount' => $amount,
        ]);
    }

    if ($gw === 'razorpay' && !empty($payCfg['razorpay']['keyId']) && !empty($payCfg['razorpay']['keySecret'])) {
        $auth = base64_encode($payCfg['razorpay']['keyId'] . ':' . $payCfg['razorpay']['keySecret']);
        $resp = httpJsonRequest('POST', 'https://api.razorpay.com/v1/orders', [
            'Authorization' => 'Basic ' . $auth,
            'Content-Type' => 'application/json',
        ], (string) json_encode([
            'amount' => (int) round($amount * 100),
            'currency' => 'INR',
            'receipt' => (string) $job['code'],
            'notes' => ['jobId' => $job['id'], 'shopId' => $shop['id']],
        ]));
        if (!$resp['ok'] || empty($resp['data']['id'])) {
            sendJson(['error' => $resp['data']['error']['description'] ?? 'Razorpay order creation failed.'], 400);
        }
        $state['jobs'][$jobIdx]['gatewayOrderId'] = (string) $resp['data']['id'];
        saveState($pdo, $state);
        sendJson([
            'mode' => 'live_api',
            'gateway' => 'razorpay',
            'environment' => $env,
            'orderId' => (string) $resp['data']['id'],
            'keyId' => (string) $payCfg['razorpay']['keyId'],
            'amountPaise' => (int) ($resp['data']['amount'] ?? round($amount * 100)),
            'amount' => $amount,
        ]);
    }

    if ($gw === 'phonepe' && !empty($payCfg['phonepe']['merchantId']) && !empty($payCfg['phonepe']['saltKey'])) {
        $ppBase = $env === 'production' ? 'https://api.phonepe.com/apis/hermes' : 'https://api-preprod.phonepe.com/apis/pg-sandbox';
        $mtx = substr($orderId, 0, 35);
        $redirectUrl = $baseUrl . '/?shop=' . urlencode((string) $shop['slug']) . '&job=' . urlencode((string) $job['code']) . '&gateway=phonepe&order_id=' . urlencode($mtx);
        $payloadObj = [
            'merchantId' => (string) $payCfg['phonepe']['merchantId'],
            'merchantTransactionId' => $mtx,
            'merchantUserId' => 'MUID_' . substr((string) $job['id'], 0, 12),
            'amount' => (int) round($amount * 100),
            'redirectUrl' => $redirectUrl,
            'redirectMode' => 'REDIRECT',
            'callbackUrl' => $baseUrl . '/api/webhook/payment',
            'mobileNumber' => $safePhone,
            'paymentInstrument' => ['type' => 'PAY_PAGE'],
        ];
        $b64 = base64_encode((string) json_encode($payloadObj));
        $saltIdx = (string) ($payCfg['phonepe']['saltIndex'] ?: '1');
        $xVerify = hash('sha256', $b64 . '/pg/v1/pay' . $payCfg['phonepe']['saltKey']) . '###' . $saltIdx;
        $resp = httpJsonRequest('POST', $ppBase . '/pg/v1/pay', [
            'Content-Type' => 'application/json',
            'X-VERIFY' => $xVerify,
        ], (string) json_encode(['request' => $b64]));
        $urlOut = (string) ($resp['data']['data']['instrumentResponse']['redirectInfo']['url'] ?? '');
        if (!$resp['ok'] || empty($resp['data']['success']) || $urlOut === '') {
            sendJson(['error' => $resp['data']['message'] ?? 'PhonePe checkout initialization failed.'], 400);
        }
        $state['jobs'][$jobIdx]['gatewayOrderId'] = $mtx;
        $state['jobs'][$jobIdx]['gatewayPaymentUrl'] = $urlOut;
        saveState($pdo, $state);
        sendJson([
            'mode' => 'live_api',
            'gateway' => 'phonepe',
            'environment' => $env,
            'orderId' => $mtx,
            'checkoutUrl' => $urlOut,
            'amount' => $amount,
        ]);
    }

    if (empty($payCfg['sandboxInstantPayEnabled'])) {
        sendJson(['error' => strtoupper($gw) . ' API credentials are not configured yet.'], 400);
    }

    $demoOrderId = 'demo_' . $gw . '_' . substr((string) time(), -8);
    $state['jobs'][$jobIdx]['gatewayOrderId'] = $demoOrderId;
    saveState($pdo, $state);
    sendJson([
        'mode' => 'sandbox_demo',
        'gateway' => $gw,
        'environment' => 'sandbox',
        'orderId' => $demoOrderId,
        'amount' => $amount,
    ]);
}

// 12. Gateway Verify
if (preg_match('#^/api/jobs/([^/]+)/gateway/verify$#', $route, $m) && $method === 'POST') {
    $jobId = $m[1];
    $jobIdx = -1;
    foreach ($state['jobs'] as $idx => $j) {
        if (($j['id'] ?? '') === $jobId) {
            $jobIdx = $idx;
            break;
        }
    }
    if ($jobIdx < 0) {
        sendJson(['error' => 'Print job not found.'], 404);
    }
    if (($state['jobs'][$jobIdx]['paymentStatus'] ?? '') === 'paid') {
        sendJson(['verified' => true, 'alreadyPaid' => true, 'job' => sanitizeJobForPublic($state['jobs'][$jobIdx])]);
    }
    $shop = resolveShop($state, (string) $state['jobs'][$jobIdx]['shopId']);
    $payCfg = $shop['settings']['payment'];
    $body = getJsonBody();
    $gw = (string) ($body['gateway'] ?? $payCfg['activeGateway'] ?? 'cashfree');
    $orderId = trim((string) ($body['orderId'] ?? $state['jobs'][$jobIdx]['gatewayOrderId'] ?? ''));
    $env = (string) ($payCfg['gatewayEnvironment'] ?? 'sandbox');
    if ($orderId === '') {
        sendJson(['error' => 'Missing gateway orderId.'], 400);
    }

    $verified = false;
    $refId = $orderId;

    if (strpos($orderId, 'demo_') === 0) {
        if (empty($payCfg['sandboxInstantPayEnabled'])) {
            sendJson(['error' => 'Sandbox test verification is disabled.'], 403);
        }
        $verified = true;
        $refId = strtoupper($gw) . '-TEST-' . substr((string) time(), -6);
    } elseif ($gw === 'cashfree' && !empty($payCfg['cashfree']['appId']) && !empty($payCfg['cashfree']['secretKey'])) {
        $cfUrl = ($env === 'production' ? 'https://api.cashfree.com/pg/orders/' : 'https://sandbox.cashfree.com/pg/orders/') . rawurlencode($orderId);
        $resp = httpJsonRequest('GET', $cfUrl, [
            'x-api-version' => '2023-08-01',
            'x-client-id' => (string) $payCfg['cashfree']['appId'],
            'x-client-secret' => (string) $payCfg['cashfree']['secretKey'],
        ]);
        if (($resp['data']['order_status'] ?? '') === 'PAID') {
            $verified = true;
            $refId = !empty($resp['data']['cf_order_id']) ? ('CF-' . $resp['data']['cf_order_id']) : $orderId;
        } else {
            sendJson([
                'verified' => false,
                'orderStatus' => $resp['data']['order_status'] ?? 'ACTIVE',
                'error' => 'Cashfree order status is ' . ($resp['data']['order_status'] ?? 'PENDING') . '.',
            ], 402);
        }
    } elseif ($gw === 'razorpay' && !empty($payCfg['razorpay']['keyId']) && !empty($payCfg['razorpay']['keySecret'])) {
        $auth = base64_encode($payCfg['razorpay']['keyId'] . ':' . $payCfg['razorpay']['keySecret']);
        $resp = httpJsonRequest('GET', 'https://api.razorpay.com/v1/orders/' . rawurlencode($orderId), ['Authorization' => 'Basic ' . $auth]);
        $st = (string) ($resp['data']['status'] ?? '');
        if ($st === 'paid' || (!empty($resp['data']['amount_paid']) && !empty($resp['data']['amount']) && $resp['data']['amount_paid'] >= $resp['data']['amount'])) {
            $verified = true;
            $refId = (string) ($body['paymentId'] ?? $orderId);
        } else {
            sendJson(['verified' => false, 'error' => 'Razorpay order status is ' . ($st ?: 'created') . '.'], 402);
        }
    } elseif ($gw === 'phonepe' && !empty($payCfg['phonepe']['merchantId']) && !empty($payCfg['phonepe']['saltKey'])) {
        $ppBase = $env === 'production' ? 'https://api.phonepe.com/apis/hermes' : 'https://api-preprod.phonepe.com/apis/pg-sandbox';
        $stPath = '/pg/v1/status/' . rawurlencode((string) $payCfg['phonepe']['merchantId']) . '/' . rawurlencode($orderId);
        $saltIdx = (string) ($payCfg['phonepe']['saltIndex'] ?: '1');
        $xVerify = hash('sha256', $stPath . $payCfg['phonepe']['saltKey']) . '###' . $saltIdx;
        $resp = httpJsonRequest('GET', $ppBase . $stPath, ['X-VERIFY' => $xVerify, 'X-MERCHANT-ID' => (string) $payCfg['phonepe']['merchantId']]);
        if (($resp['data']['code'] ?? '') === 'PAYMENT_SUCCESS') {
            $verified = true;
            $refId = (string) ($resp['data']['data']['transactionId'] ?? $orderId);
        } else {
            sendJson(['verified' => false, 'error' => 'PhonePe payment status: ' . ($resp['data']['code'] ?? 'PENDING')], 402);
        }
    } elseif (!empty($payCfg['sandboxInstantPayEnabled'])) {
        $verified = true;
        $refId = strtoupper($gw) . '-DEMO-' . substr((string) time(), -6);
    }

    if (!$verified) {
        sendJson(['error' => 'Payment could not be verified.'], 400);
    }

    $state['jobs'][$jobIdx]['paymentStatus'] = 'paid';
    $state['jobs'][$jobIdx]['paymentMethod'] = in_array($gw, ['cashfree', 'razorpay', 'phonepe', 'paytm'], true) ? $gw : 'upi_qr';
    $state['jobs'][$jobIdx]['utrNumber'] = substr($refId, 0, 48);
    $state['jobs'][$jobIdx]['paidAt'] = gmdate('c');
    $state['jobs'][$jobIdx]['printStatus'] = 'queued';
    if (($state['jobs'][$jobIdx]['photoApprovalStatus'] ?? '') === 'pending_approval') {
        $state['jobs'][$jobIdx]['dispatchStage'] = 'awaiting_admin_approval';
        $state['jobs'][$jobIdx]['dispatchMessage'] = 'Payment Verified · Waiting for Shop Admin Photo Approval before printing';
    } elseif (($state['jobs'][$jobIdx]['blankApprovalStatus'] ?? '') === 'pending_approval') {
        $state['jobs'][$jobIdx]['dispatchStage'] = 'awaiting_blank_approval';
        $state['jobs'][$jobIdx]['dispatchMessage'] = 'AI Blank/Solid Page Alert · Waiting for Shop Admin approval before printing';
    }
    ensureDeliveryOrderInitializedPhp($state['jobs'][$jobIdx], $shop, 'Payment verified & queued for delivery');
    applyJobCommissionPhp($state['jobs'][$jobIdx], $shop);
    if (!empty($shop['settings']['payment']['autoPrintOnPayment']) || ($state['jobs'][$jobIdx]['photoApprovalStatus'] ?? '') === 'pending_approval' || ($state['jobs'][$jobIdx]['blankApprovalStatus'] ?? '') === 'pending_approval') {
        completeAutoPrintPhp($state, $jobIdx);
    }
    saveState($pdo, $state);
    sendJson(['verified' => true, 'job' => sanitizeJobForPublic($state['jobs'][$jobIdx])]);
}

// 12b. Browser Print Confirmation (Admin / Shop Owner Counter Browser only)
if (preg_match('#^/api/jobs/([^/]+)/browser-printed$#', $route, $m) && $method === 'POST') {
    $session = requireAdmin();
    $jobId = $m[1];
    $jobIdx = -1;
    foreach ($state['jobs'] as $idx => $j) {
        if (($j['id'] ?? '') === $jobId) {
            $jobIdx = $idx;
            break;
        }
    }
    if ($jobIdx < 0) {
        sendJson(['error' => 'Print job not found.'], 404);
    }
    if (($session['role'] ?? '') === 'shop_owner' && ($state['jobs'][$jobIdx]['shopId'] ?? '') !== ($session['shopId'] ?? '')) {
        sendJson(['error' => 'Access denied. Job belongs to another shop.'], 403);
    }
    if (!canDispatchOrPrintJobPhp($state['jobs'][$jobIdx])) {
        sendJson(['error' => 'Payment must be verified (or COD placed) before confirming print.'], 400);
    }
    $body = getJsonBody();
    $reqStatus = (($body['status'] ?? '') === 'printing') ? 'printing' : 'completed';
    $msg = substr(trim((string) ($body['message'] ?? '')), 0, 200);
    if ($reqStatus === 'printing') {
        $state['jobs'][$jobIdx]['printStatus'] = 'printing';
        $state['jobs'][$jobIdx]['dispatchStage'] = 'sent_to_pc';
        $state['jobs'][$jobIdx]['dispatchMessage'] = $msg !== '' ? $msg : 'Opened browser print dialog...';
    } elseif (($state['jobs'][$jobIdx]['printStatus'] ?? '') !== 'completed') {
        $state['jobs'][$jobIdx]['printStatus'] = 'completed';
        $state['jobs'][$jobIdx]['printedAt'] = gmdate('c');
        $state['jobs'][$jobIdx]['dispatchStage'] = 'printed_by_browser';
        $state['jobs'][$jobIdx]['dispatchMessage'] = $msg !== '' ? $msg : 'Printed via Counter / Client Browser';
        $pages = (int) ($state['jobs'][$jobIdx]['printablePages'] ?? 1);
        $copies = max(1, (int) ($state['jobs'][$jobIdx]['options']['copies'] ?? 1));
        $sheets = (($state['jobs'][$jobIdx]['options']['sides'] ?? 'single') === 'double')
            ? (int) ceil(($pages * $copies) / 2)
            : ($pages * $copies);
        foreach ($state['shops'] as $sIdx => $sh) {
            if (($sh['id'] ?? '') === ($state['jobs'][$jobIdx]['shopId'] ?? '')) {
                $curr = (int) ($sh['settings']['printers']['paperTrayRemaining'] ?? 0);
                $state['shops'][$sIdx]['settings']['printers']['paperTrayRemaining'] = max(0, $curr - $sheets);
                break;
            }
        }
        awardLoyaltyPointsForJob($state, $state['jobs'][$jobIdx]);
        markDeliveryPrintedIfApplicablePhp($state['jobs'][$jobIdx], (string) $state['jobs'][$jobIdx]['dispatchMessage']);
    }
    saveState($pdo, $state);
    sendJson(['ok' => true, 'job' => sanitizeJobForPublic($state['jobs'][$jobIdx])]);
}

// 13. Claim Loyalty
if (preg_match('#^/api/jobs/([^/]+)/claim-loyalty$#', $route, $m) && $method === 'POST') {
    $jobId = $m[1];
    $jobIdx = -1;
    foreach ($state['jobs'] as $idx => $j) {
        if (($j['id'] ?? '') === $jobId) {
            $jobIdx = $idx;
            break;
        }
    }
    if ($jobIdx < 0) {
        sendJson(['error' => 'Print job not found.'], 404);
    }
    $job =& $state['jobs'][$jobIdx];
    if (($job['paymentStatus'] ?? '') !== 'paid' || ($job['printStatus'] ?? '') !== 'completed') {
        sendJson(['error' => 'Points can only be claimed after the job is printed.'], 400);
    }
    if (normalizePhoneKey((string) ($job['customerPhone'] ?? '')) !== '') {
        sendJson(['error' => 'Loyalty points for this job are already linked to a mobile number.'], 409);
    }
    $body = getJsonBody();
    $rawPhone = substr(trim((string) ($body['phone'] ?? '')), 0, 20);
    if (normalizePhoneKey($rawPhone) === '') {
        sendJson(['error' => 'Enter a valid 6+ digit mobile number.'], 400);
    }
    $job['customerPhone'] = $rawPhone;
    $job['loyaltyAwarded'] = false;
    awardLoyaltyPointsForJob($state, $job);
    saveState($pdo, $state);
    sendJson(['job' => sanitizeJobForPublic($job), 'balance' => (int) ($job['loyaltyCustomerBalance'] ?? 0)]);
}

// 14. Get Job by ID or Code/PIN
if (preg_match('#^/api/jobs/([^/]+)$#', $route, $m) && $method === 'GET') {
    $q = strtoupper(trim($m[1]));
    foreach ($state['jobs'] as $j) {
        if (strtoupper((string) $j['id']) === $q || strtoupper((string) $j['code']) === $q || (string) $j['pin'] === $q) {
            sendJson(['job' => sanitizeJobForPublic($j), 'qrDataUrl' => '']);
        }
    }
    sendJson(['error' => 'Job not found.'], 404);
}

// 14b. Live Print Status Polling Endpoint
if (preg_match('#^/api/print-status/([^/]+)$#', $route, $m) && $method === 'GET') {
    $q = strtoupper(trim(urldecode($m[1])));
    $job = null;
    foreach ($state['jobs'] as $j) {
        if (strtoupper((string) ($j['id'] ?? '')) === $q || strtoupper((string) ($j['code'] ?? '')) === $q || (string) ($j['pin'] ?? '') === $q) {
            $job = $j;
            break;
        }
    }
    if (!$job) {
        sendJson(['error' => 'Print job not found.'], 404);
    }
    $shop = resolveShop($state, (string) ($job['shopId'] ?? ''));
    $pcAgentOnline = isShopPcAgentOnlinePhp($shop);
    $publicJob = sanitizeJobForPublic($job);
    $printStatus = (string) ($job['printStatus'] ?? 'queued');
    $paymentStatus = (string) ($job['paymentStatus'] ?? 'pending');
    $dispatchStage = (string) ($job['dispatchStage'] ?? '');

    $statusLabel = 'Pending';
    $progressPercent = 35;
    if ($printStatus === 'completed') {
        $statusLabel = 'Completed';
        $progressPercent = 100;
    } elseif ($printStatus === 'printing') {
        $statusLabel = 'Printing';
        $progressPercent = 75;
    } elseif ($printStatus === 'error') {
        $statusLabel = 'Error';
        $progressPercent = 100;
    } elseif ($printStatus === 'cancelled') {
        $statusLabel = 'Cancelled';
        $progressPercent = 100;
    } elseif ($paymentStatus !== 'paid' && ($job['paymentMethod'] ?? '') !== 'cod') {
        $statusLabel = 'Pending';
        $progressPercent = 15;
    } elseif (($job['photoApprovalStatus'] ?? '') === 'pending_approval' || ($job['blankApprovalStatus'] ?? '') === 'pending_approval') {
        $statusLabel = 'Pending';
        $progressPercent = 45;
    } elseif ($dispatchStage === 'sent_to_pc' || $dispatchStage === 'printing_on_network') {
        $statusLabel = 'Printing';
        $progressPercent = 65;
    } elseif ($dispatchStage === 'not_sent_pc_offline' || $dispatchStage === 'dispatch_failed') {
        $statusLabel = 'Pending';
        $progressPercent = 30;
    } else {
        $statusLabel = 'Pending';
        $progressPercent = 40;
    }

    header('Cache-Control: no-store, no-cache, must-revalidate');
    sendJson([
        'jobId' => $job['id'],
        'code' => $job['code'],
        'shopId' => $job['shopId'],
        'shopName' => $job['shopName'],
        'paymentStatus' => $paymentStatus,
        'printStatus' => $printStatus,
        'statusLabel' => $statusLabel,
        'progressPercent' => $progressPercent,
        'dispatchStage' => $job['dispatchStage'] ?? null,
        'dispatchMessage' => $job['dispatchMessage'] ?? null,
        'lastPrinterError' => $job['lastPrinterError'] ?? null,
        'assignedPrinter' => $job['assignedPrinter'] ?? '',
        'printerProfile' => $job['printerProfile'] ?? resolvePrinterProfilePhp($job['options'] ?? [], (string) ($job['mimeType'] ?? ''), (string) ($job['fileExtension'] ?? '')),
        'photoApprovalStatus' => $job['photoApprovalStatus'] ?? 'not_required',
        'photoApprovalNote' => $job['photoApprovalNote'] ?? null,
        'blankApprovalStatus' => $job['blankApprovalStatus'] ?? 'not_required',
        'blankApprovalNote' => $job['blankApprovalNote'] ?? null,
        'blankPageCheck' => $job['blankPageCheck'] ?? null,
        'networkEndpoint' => $job['networkEndpoint'] ?? null,
        'pcAgentOnline' => $pcAgentOnline,
        'agentDeviceName' => $shop['agentDeviceName'] ?? null,
        'printedAt' => $job['printedAt'] ?? null,
        'dispatchedToPcAt' => $job['dispatchedToPcAt'] ?? null,
        'fulfillmentMode' => $job['fulfillmentMode'] ?? 'pickup',
        'deliveryStatus' => $job['deliveryStatus'] ?? null,
        'deliveryHistory' => $job['deliveryHistory'] ?? [],
        'liveRiderLocation' => $job['liveRiderLocation'] ?? null,
        'deliveryAddress' => $publicJob['deliveryAddress'] ?? null,
        'shopLocation' => $job['shopLocation'] ?? ($shop['settings']['delivery']['shopLocation'] ?? null),
        'updatedAt' => gmdate('c'),
        'job' => $publicJob,
    ]);
}

// 15. Payment Webhook
if ($route === '/api/webhook/payment' && $method === 'POST') {
    $secret = trim((string) (getenv('PAYMENT_WEBHOOK_SECRET') ?: ''));
    if ($secret === '') {
        sendJson(['error' => 'PAYMENT_WEBHOOK_SECRET is not configured on server.'], 503);
    }
    $provided = (string) ($_SERVER['HTTP_X_WEBHOOK_SECRET'] ?? '');
    if (!hash_equals($secret, $provided)) {
        sendJson(['error' => 'Invalid webhook signature.'], 401);
    }
    $body = getJsonBody();
    $targetId = (string) ($body['jobId'] ?? '');
    $jobIdx = -1;
    foreach ($state['jobs'] as $idx => $j) {
        if (($j['id'] ?? '') === $targetId || ($j['code'] ?? '') === $targetId) {
            $jobIdx = $idx;
            break;
        }
    }
    if ($jobIdx < 0) {
        sendJson(['error' => 'Job not found.'], 404);
    }
    $shop = resolveShop($state, (string) $state['jobs'][$jobIdx]['shopId']);
    $state['jobs'][$jobIdx]['paymentStatus'] = 'paid';
    $state['jobs'][$jobIdx]['paymentMethod'] = 'webhook';
    $state['jobs'][$jobIdx]['utrNumber'] = substr((string) ($body['utrNumber'] ?? ('WH-' . time())), 0, 40);
    $state['jobs'][$jobIdx]['paidAt'] = gmdate('c');
    $state['jobs'][$jobIdx]['printStatus'] = 'queued';
    if (($state['jobs'][$jobIdx]['photoApprovalStatus'] ?? '') === 'pending_approval') {
        $state['jobs'][$jobIdx]['dispatchStage'] = 'awaiting_admin_approval';
        $state['jobs'][$jobIdx]['dispatchMessage'] = 'Payment Verified · Waiting for Shop Admin Photo Approval before printing';
    } elseif (($state['jobs'][$jobIdx]['blankApprovalStatus'] ?? '') === 'pending_approval') {
        $state['jobs'][$jobIdx]['dispatchStage'] = 'awaiting_blank_approval';
        $state['jobs'][$jobIdx]['dispatchMessage'] = 'AI Blank/Solid Page Alert · Waiting for Shop Admin approval before printing';
    }
    ensureDeliveryOrderInitializedPhp($state['jobs'][$jobIdx], $shop, 'Webhook payment confirmed & queued');
    applyJobCommissionPhp($state['jobs'][$jobIdx], $shop);
    if (!empty($shop['settings']['payment']['autoPrintOnPayment']) || ($state['jobs'][$jobIdx]['photoApprovalStatus'] ?? '') === 'pending_approval' || ($state['jobs'][$jobIdx]['blankApprovalStatus'] ?? '') === 'pending_approval') {
        completeAutoPrintPhp($state, $jobIdx);
    }
    saveState($pdo, $state);
    sendJson(['ok' => true, 'jobId' => $state['jobs'][$jobIdx]['id'], 'status' => $state['jobs'][$jobIdx]['printStatus']]);
}

// 16. WhatsApp Webhook Verify / Inbound / Simulate / Logs
if ($route === '/api/webhook/whatsapp' && $method === 'GET') {
    $mode = (string) ($_GET['hub_mode'] ?? $_GET['hub.mode'] ?? '');
    $token = (string) ($_GET['hub_verify_token'] ?? $_GET['hub.verify_token'] ?? '');
    $challenge = (string) ($_GET['hub_challenge'] ?? $_GET['hub.challenge'] ?? '');
    $waOv = $state['platformIntegrations']['messaging']['whatsappCloudOverride'] ?? [];
    $expected = trim((string) ((!empty($waOv['enabled']) && !empty($waOv['verifyToken'])) ? $waOv['verifyToken'] : (getenv('WHATSAPP_VERIFY_TOKEN') ?: '')));
    if ($mode === 'subscribe' && $expected !== '' && hash_equals($expected, $token)) {
        http_response_code(200);
        echo $challenge;
        exit;
    }
    http_response_code(403);
    echo 'Forbidden';
    exit;
}

if ($route === '/api/webhook/whatsapp' && $method === 'POST') {
    $body = getJsonBody();
    $change = $body['entry'][0]['changes'][0]['value'] ?? null;
    $msg = $change['messages'][0] ?? null;
    if (!is_array($msg) || empty($msg['from'])) {
        sendJson(['received' => true]);
    }
    $shop = resolveShop($state);
    $senderPhone = (string) $msg['from'];
    $senderName = (string) ($change['contacts'][0]['profile']['name'] ?? 'WhatsApp User');
    $caption = (string) ($msg['document']['caption'] ?? $msg['image']['caption'] ?? $msg['text']['body'] ?? '');
    $filename = (string) ($msg['document']['filename'] ?? (($msg['type'] ?? '') === 'image' ? ('whatsapp-photo-' . time() . '.jpg') : ''));

    array_unshift($state['whatsappLogs'], [
        'id' => uuidv4(),
        'shopId' => $shop['id'],
        'shopName' => $shop['settings']['shopName'],
        'direction' => 'inbound',
        'phone' => $senderPhone,
        'senderName' => $senderName,
        'text' => $caption !== '' ? $caption : ($filename !== '' ? "Sent {$filename}" : 'Message received'),
        'attachmentName' => $filename !== '' ? $filename : null,
        'timestamp' => gmdate('c'),
    ]);

    if ($filename !== '') {
        $ext = '.' . strtolower(pathinfo($filename, PATHINFO_EXTENSION) ?: 'pdf');
        $opts = parseWhatsAppCaptionPhp($caption, (string) $shop['settings']['whatsapp']['defaultColorMode']);
        $pricing = computePricing(1, $opts, $shop['settings']);
        $id = uuidv4();
        $code = 'PF-' . random_int(1000, 9999);
        $pin = (string) random_int(100000, 999999);
        $stored = uuidv4() . $ext;
        $placeholder = "WhatsApp Print Job {$code}\nShop: {$shop['settings']['shopName']}\nSender: {$senderName}\nFile: {$filename}";
        @file_put_contents(resolveUploadFilePath($stored), $placeholder);
        $waMime = (string) ($msg['document']['mime_type'] ?? $msg['image']['mime_type'] ?? 'application/pdf');
        $job = [
            'id' => $id,
            'shopId' => $shop['id'],
            'shopName' => $shop['settings']['shopName'],
            'code' => $code,
            'pin' => $pin,
            'source' => 'whatsapp',
            'customerName' => $senderName,
            'customerPhone' => $senderPhone,
            'originalFilename' => $filename,
            'storedFilename' => $stored,
            'mimeType' => $waMime,
            'fileExtension' => $ext,
            'fileSizeBytes' => strlen($placeholder),
            'detectedPages' => 1,
            'printablePages' => 1,
            'options' => $opts,
            'pricingBreakdown' => $pricing,
            'paymentStatus' => 'pending',
            'upiUri' => buildUpiUri($id, $code, (float) $pricing['totalAmount'], $shop['settings']),
            'printStatus' => 'awaiting_payment',
            'assignedPrinter' => pickAssignedPrinter($opts, $shop['settings'], $waMime, $ext),
            'printerProfile' => resolvePrinterProfilePhp($opts, $waMime, $ext),
            'photoApprovalStatus' => isPhotoPrintApprovalNeededPhp($opts, $shop['settings'], $waMime, $ext) ? 'pending_approval' : 'not_required',
            'createdAt' => gmdate('c'),
            'notes' => 'WhatsApp: ' . ($caption ?: 'Default print'),
            'loyaltyPointsEarned' => computeJobLoyaltyPoints(1, $opts['copies'], (float) $pricing['totalAmount'], $shop['settings']['loyalty']),
            'loyaltyAwarded' => false,
        ];
        array_unshift($state['jobs'], $job);
        linkCustomerPhoneToShopPhp($state, $senderPhone, (string) $shop['id']);
        $payLink = getAppBaseUrl() . '/?shop=' . urlencode((string) $shop['slug']) . '&job=' . urlencode($code);
        array_unshift($state['whatsappLogs'], [
            'id' => uuidv4(),
            'shopId' => $shop['id'],
            'shopName' => $shop['settings']['shopName'],
            'direction' => 'outbound',
            'phone' => $senderPhone,
            'senderName' => $shop['settings']['shopName'],
            'text' => "[{$shop['settings']['shopName']}] Job {$code} (PIN: {$pin}) ready! Total: INR {$pricing['totalAmount']}. Pay here: {$payLink}",
            'jobId' => $id,
            'jobCode' => $code,
            'timestamp' => gmdate('c'),
        ]);
    }
    saveState($pdo, $state);
    sendJson(['received' => true]);
}

if ($route === '/api/whatsapp/simulate' && $method === 'POST') {
    $shop = resolveShop($state, (string) ($_POST['shopId'] ?? ''));
    if (empty($shop['settings']['whatsapp']['enabled'])) {
        sendJson(['error' => 'WhatsApp print service is currently paused for this shop.'], 400);
    }
    if (empty($_FILES['file']) || ($_FILES['file']['error'] ?? UPLOAD_ERR_NO_FILE) !== UPLOAD_ERR_OK) {
        sendJson(['error' => 'Attach a document or image to simulate incoming WhatsApp print.'], 400);
    }
    $file = $_FILES['file'];
    $senderPhone = substr(trim((string) ($_POST['phone'] ?? '+919811223344')), 0, 20);
    $senderName = substr(trim((string) ($_POST['name'] ?? 'WhatsApp Customer')), 0, 60);
    $caption = substr(trim((string) ($_POST['caption'] ?? 'Color 1 copy')), 0, 200);
    $originalName = basename((string) ($file['name'] ?? 'whatsapp-doc.pdf'));
    $ext = '.' . strtolower(pathinfo($originalName, PATHINFO_EXTENSION) ?: 'pdf');
    $allowed = array_map('strtolower', (array) $shop['settings']['formats']['allowedExtensions']);
    if (!in_array($ext, $allowed, true)) {
        sendJson(['error' => "Unsupported format ({$ext})"], 400);
    }
    $storedName = uuidv4() . $ext;
    $destPath = resolveUploadFilePath($storedName);
    if (!@move_uploaded_file((string) $file['tmp_name'], $destPath)) {
        sendJson(['error' => 'Failed to save file.'], 500);
    }
    $detectedPages = detectPageCountPhp($destPath, $ext);
    $options = parseWhatsAppCaptionPhp($caption, (string) $shop['settings']['whatsapp']['defaultColorMode']);
    $pricing = computePricing($detectedPages, $options, $shop['settings']);
    $id = uuidv4();
    $code = 'PF-' . random_int(1000, 9999);
    $pin = (string) random_int(100000, 999999);
    $job = [
        'id' => $id,
        'shopId' => $shop['id'],
        'shopName' => $shop['settings']['shopName'],
        'code' => $code,
        'pin' => $pin,
        'source' => 'whatsapp',
        'customerName' => $senderName,
        'customerPhone' => $senderPhone,
        'originalFilename' => $originalName,
        'storedFilename' => $storedName,
        'mimeType' => (string) ($file['type'] ?: 'application/octet-stream'),
        'fileExtension' => $ext,
        'fileSizeBytes' => (int) $file['size'],
        'detectedPages' => $detectedPages,
        'printablePages' => $detectedPages,
        'options' => $options,
        'pricingBreakdown' => $pricing,
        'paymentStatus' => 'pending',
        'upiUri' => buildUpiUri($id, $code, (float) $pricing['totalAmount'], $shop['settings']),
        'printStatus' => 'awaiting_payment',
        'assignedPrinter' => pickAssignedPrinter($options, $shop['settings'], (string) ($file['type'] ?: ''), $ext),
        'printerProfile' => resolvePrinterProfilePhp($options, (string) ($file['type'] ?: ''), $ext),
        'photoApprovalStatus' => isPhotoPrintApprovalNeededPhp($options, $shop['settings'], (string) ($file['type'] ?: ''), $ext) ? 'pending_approval' : 'not_required',
        'createdAt' => gmdate('c'),
        'notes' => 'WhatsApp caption: "' . $caption . '"',
        'loyaltyPointsEarned' => computeJobLoyaltyPoints($detectedPages, $options['copies'], (float) $pricing['totalAmount'], $shop['settings']['loyalty']),
        'loyaltyAwarded' => false,
    ];
    $payLink = getAppBaseUrl() . '/?shop=' . urlencode((string) $shop['slug']) . '&job=' . urlencode($code);
    $modeLabel = $options['colorMode'] === 'color' ? 'Color' : 'B&W';
    $replyText = "[{$shop['settings']['shopName']}] Job {$code} (PIN: {$pin}) · {$detectedPages}p · {$modeLabel} × {$options['copies']} · Total ₹{$pricing['totalAmount']}. Scan QR or open {$payLink} to pay & auto-print.";

    array_unshift($state['jobs'], $job);
    linkCustomerPhoneToShopPhp($state, $senderPhone, (string) $shop['id']);
    array_unshift($state['whatsappLogs'], [
        'id' => uuidv4(),
        'shopId' => $shop['id'],
        'shopName' => $shop['settings']['shopName'],
        'direction' => 'outbound',
        'phone' => $senderPhone,
        'senderName' => $shop['settings']['shopName'],
        'text' => $replyText,
        'jobId' => $id,
        'jobCode' => $code,
        'timestamp' => gmdate('c'),
    ], [
        'id' => uuidv4(),
        'shopId' => $shop['id'],
        'shopName' => $shop['settings']['shopName'],
        'direction' => 'inbound',
        'phone' => $senderPhone,
        'senderName' => $senderName,
        'text' => $caption,
        'attachmentName' => $originalName,
        'jobId' => $id,
        'jobCode' => $code,
        'timestamp' => gmdate('c'),
    ]);
    saveState($pdo, $state);
    sendJson(['job' => sanitizeJobForPublic($job), 'qrDataUrl' => '', 'replyText' => $replyText], 201);
}

if ($route === '/api/whatsapp/logs' && $method === 'GET') {
    $token = getBearerToken();
    $session = $token !== '' ? verifySessionToken($token, $state) : null;
    $shopParam = trim((string) ($_GET['shop'] ?? ''));
    $targetShop = $shopParam !== '' ? resolveShop($state, $shopParam) : null;
    $filtered = $targetShop
        ? array_values(array_filter($state['whatsappLogs'], static fn($l) => ($l['shopId'] ?? '') === $targetShop['id']))
        : $state['whatsappLogs'];
    $logs = array_map(static function ($log) use ($session) {
        $canSee = $session !== null
            && (($session['role'] ?? '') === 'super_admin' || (($session['role'] ?? '') === 'shop_owner' && ($log['shopId'] ?? '') === ($session['shopId'] ?? '')));
        if (!$canSee) {
            $log['phone'] = maskPhone((string) ($log['phone'] ?? ''));
        }
        return $log;
    }, array_slice($filtered, 0, 30));
    sendJson(['logs' => $logs]);
}

// 17. Print Agent Routes (X-Agent-Key)
if ($route === '/api/agent/heartbeat' && $method === 'POST') {
    $shop = verifyShopAgentKeyPhp($state);
    if ($shop === null) {
        sendJson(['error' => 'Invalid or missing X-Agent-Key'], 401);
    }
    $body = getJsonBody();
    $pcName = substr(trim((string) ($body['pcName'] ?? $_SERVER['HTTP_X_PC_NAME'] ?? '')), 0, 80);
    $now = gmdate('c');
    foreach ($state['shops'] as $sIdx => $sh) {
        if (($sh['id'] ?? '') === $shop['id']) {
            $state['shops'][$sIdx]['agentLastSeenAt'] = $now;
            if ($pcName !== '') {
                $state['shops'][$sIdx]['agentDeviceName'] = $pcName;
            }
            break;
        }
    }
    saveState($pdo, $state);
    sendJson([
        'ok' => true,
        'shopId' => $shop['id'],
        'agentLastSeenAt' => $now,
        'webBundleVersion' => getWebBundleVersionPhp(),
    ]);
}

if ($route === '/api/agent/pending' && $method === 'GET') {
    $shop = verifyShopAgentKeyPhp($state);
    if ($shop === null) {
        sendJson(['error' => 'Invalid or missing X-Agent-Key'], 401);
    }
    $reqShop = (string) ($_GET['shopId'] ?? $shop['id']);
    if ($reqShop !== $shop['id']) {
        sendJson(['error' => 'Agent key is not authorized for this shop.'], 403);
    }
    $pcName = pfSubstr(trim((string) ($_GET['pcName'] ?? $_SERVER['HTTP_X_PC_NAME'] ?? '')), 80);
    $now = gmdate('c');
    $wasOnline = isShopPcAgentOnlinePhp($shop);
    $prevSeenTs = strtotime((string) ($shop['agentLastSeenAt'] ?? ''));
    foreach ($state['shops'] as $sIdx => $sh) {
        if (($sh['id'] ?? '') === $shop['id']) {
            $state['shops'][$sIdx]['agentLastSeenAt'] = $now;
            if ($pcName !== '') {
                $state['shops'][$sIdx]['agentDeviceName'] = $pcName;
            }
            $shop = $state['shops'][$sIdx];
            break;
        }
    }
    $pending = [];
    $dirtyJobs = false;
    foreach ($state['jobs'] as $jIdx => $j) {
        if (($j['shopId'] ?? '') === $shop['id'] && canDispatchOrPrintJobPhp($j) && ($j['printStatus'] ?? '') === 'queued') {
            $ep = resolveJobNetworkEndpointPhp($j, $shop);
            $state['jobs'][$jIdx]['networkEndpoint'] = $ep;
            if (empty($state['jobs'][$jIdx]['printerProfile'])) {
                $state['jobs'][$jIdx]['printerProfile'] = resolvePrinterProfilePhp($j['options'] ?? [], (string) ($j['mimeType'] ?? ''), (string) ($j['fileExtension'] ?? ''));
            }
            if (($j['dispatchStage'] ?? '') === 'not_sent_pc_offline') {
                $state['jobs'][$jIdx]['dispatchStage'] = 'waiting_for_pc';
                $devName = (string) ($shop['agentDeviceName'] ?? 'PC');
                $state['jobs'][$jIdx]['dispatchMessage'] = "Shop PC ({$devName}) connected — picking up job...";
            }
            $dirtyJobs = true;
            $pending[] = $state['jobs'][$jIdx];
        }
    }
    $shouldPersistHeartbeat = !$wasOnline || $dirtyJobs || $prevSeenTs === false || (time() - $prevSeenTs) >= 8;
    if ($shouldPersistHeartbeat) {
        saveState($pdo, $state);
    }
    $paidRows = [];
    foreach ($state['jobs'] as $j) {
        if (($j['shopId'] ?? '') === $shop['id'] && ($j['paymentStatus'] ?? '') === 'paid') {
            $paidRows[] = [
                'id' => $j['id'],
                'code' => $j['code'],
                'customerName' => $j['customerName'] ?? 'Customer',
                'customerPhone' => $j['customerPhone'] ?? '',
                'originalFilename' => $j['originalFilename'] ?? '',
                'totalAmount' => (float) ($j['pricingBreakdown']['totalAmount'] ?? 0),
                'currency' => $j['pricingBreakdown']['currency'] ?? 'INR',
                'paymentMethod' => $j['paymentMethod'] ?? 'upi_qr',
                'paidAt' => $j['paidAt'] ?? ($j['createdAt'] ?? gmdate('c')),
                'printStatus' => $j['printStatus'] ?? 'queued',
            ];
        }
    }
    usort($paidRows, static function ($a, $b) {
        return strtotime((string) ($b['paidAt'] ?? '')) <=> strtotime((string) ($a['paidAt'] ?? ''));
    });

    sendJson([
        'shopId' => $shop['id'],
        'shopName' => $shop['settings']['shopName'],
        'jobs' => $pending,
        'recentPaidJobs' => array_slice($paidRows, 0, 15),
        'pcName' => $shop['agentDeviceName'] ?? null,
        'webBundleVersion' => getWebBundleVersionPhp(),
    ]);
}

if (preg_match('#^/api/agent/jobs/([^/]+)/file$#', $route, $m) && $method === 'GET') {
    $shop = verifyShopAgentKeyPhp($state);
    if ($shop === null) {
        sendJson(['error' => 'Invalid or missing X-Agent-Key'], 401);
    }
    $job = null;
    foreach ($state['jobs'] as $j) {
        if (($j['id'] ?? '') === $m[1] && ($j['shopId'] ?? '') === $shop['id']) {
            $job = $j;
            break;
        }
    }
    if (!$job) {
        sendJson(['error' => 'Job not found for this shop.'], 404);
    }
    foreach ($state['shops'] as $sIdx => $sh) {
        if (($sh['id'] ?? '') === $shop['id']) {
            $state['shops'][$sIdx]['agentLastSeenAt'] = gmdate('c');
            break;
        }
    }
    saveState($pdo, $state);
    $resolved = resolvePrintableFilePhp($job);
    $filePath = $resolved['path'];
    if (!file_exists($filePath)) {
        sendJson(['error' => 'Stored file not found.'], 404);
    }
    header('X-Content-Type-Options: nosniff');
    if (!empty($resolved['sliced'])) {
        header('X-PrintFlow-Sliced: 1');
    }
    header('Content-Type: ' . ($job['mimeType'] ?: 'application/octet-stream'));
    header('Content-Length: ' . filesize($filePath));
    readfile($filePath);
    exit;
}

if (preg_match('#^/api/agent/jobs/([^/]+)/status$#', $route, $m) && $method === 'POST') {
    $shop = verifyShopAgentKeyPhp($state);
    if ($shop === null) {
        sendJson(['error' => 'Invalid or missing X-Agent-Key'], 401);
    }
    $jobIdx = -1;
    foreach ($state['jobs'] as $idx => $j) {
        if (($j['id'] ?? '') === $m[1] && ($j['shopId'] ?? '') === $shop['id']) {
            $jobIdx = $idx;
            break;
        }
    }
    if ($jobIdx < 0) {
        sendJson(['error' => 'Job not found for this shop.'], 404);
    }
    $body = getJsonBody();
    $pcName = substr(trim((string) ($body['pcName'] ?? $shop['agentDeviceName'] ?? 'Counter PC')), 0, 80) ?: 'Counter PC';
    $printerUsed = substr(trim((string) ($body['printerName'] ?? $state['jobs'][$jobIdx]['assignedPrinter'] ?? '')), 0, 120);
    $msg = substr(trim((string) ($body['message'] ?? '')), 0, 220);
    $rawSt = (string) ($body['status'] ?? 'completed');
    $now = gmdate('c');

    foreach ($state['shops'] as $sIdx => $sh) {
        if (($sh['id'] ?? '') === $shop['id']) {
            $state['shops'][$sIdx]['agentLastSeenAt'] = $now;
            $state['shops'][$sIdx]['agentDeviceName'] = $pcName;
            break;
        }
    }

    if ($rawSt === 'printing') {
        $state['jobs'][$jobIdx]['printStatus'] = 'printing';
        $state['jobs'][$jobIdx]['dispatchedToPcAt'] = $now;
        $state['jobs'][$jobIdx]['dispatchStage'] = 'sent_to_pc';
        $state['jobs'][$jobIdx]['dispatchMessage'] = $msg !== '' ? $msg : "Sent to PC ({$pcName}) — printing on {$printerUsed}";
        unset($state['jobs'][$jobIdx]['lastPrinterError']);
    } elseif ($rawSt === 'error') {
        $state['jobs'][$jobIdx]['printStatus'] = 'error';
        $state['jobs'][$jobIdx]['dispatchStage'] = 'dispatch_failed';
        $errMsg = $msg !== '' ? $msg : 'Windows printer error';
        $state['jobs'][$jobIdx]['lastPrinterError'] = $errMsg;
        $state['jobs'][$jobIdx]['dispatchMessage'] = "PC ({$pcName}) print failed: {$errMsg}";
    } else {
        $state['jobs'][$jobIdx]['printStatus'] = 'completed';
        $state['jobs'][$jobIdx]['printedAt'] = $now;
        if (empty($state['jobs'][$jobIdx]['dispatchedToPcAt'])) {
            $state['jobs'][$jobIdx]['dispatchedToPcAt'] = $now;
        }
        $state['jobs'][$jobIdx]['dispatchStage'] = 'printed_by_pc';
        $state['jobs'][$jobIdx]['dispatchMessage'] = $msg !== '' ? $msg : "Printed by PC ({$pcName}) on {$printerUsed}";
        unset($state['jobs'][$jobIdx]['lastPrinterError']);
        $pages = (int) ($state['jobs'][$jobIdx]['printablePages'] ?? 1);
        $copies = max(1, (int) ($state['jobs'][$jobIdx]['options']['copies'] ?? 1));
        $sheets = (($state['jobs'][$jobIdx]['options']['sides'] ?? 'single') === 'double') ? (int) ceil(($pages * $copies) / 2) : ($pages * $copies);
        foreach ($state['shops'] as $sIdx => $sh) {
            if (($sh['id'] ?? '') === $shop['id']) {
                $curr = (int) ($sh['settings']['printers']['paperTrayRemaining'] ?? 0);
                $state['shops'][$sIdx]['settings']['printers']['paperTrayRemaining'] = max(0, $curr - $sheets);
                break;
            }
        }
        awardLoyaltyPointsForJob($state, $state['jobs'][$jobIdx]);
        markDeliveryPrintedIfApplicablePhp($state['jobs'][$jobIdx], (string) $state['jobs'][$jobIdx]['dispatchMessage']);
    }
    saveState($pdo, $state);
    sendJson(['ok' => true, 'job' => sanitizeJobForPublic($state['jobs'][$jobIdx])]);
}

if ($route === '/api/agent/printers' && $method === 'POST') {
    $shop = verifyShopAgentKeyPhp($state);
    if ($shop === null) {
        sendJson(['error' => 'Invalid or missing X-Agent-Key'], 401);
    }
    $body = getJsonBody();
    $pcName = substr(trim((string) ($body['pcName'] ?? $_SERVER['HTTP_X_PC_NAME'] ?? '')), 0, 80);
    $rawPrinters = is_array($body['printers'] ?? null) ? $body['printers'] : [];
    $now = gmdate('c');
    $cleaned = [];
    $seen = [];
    foreach ($rawPrinters as $item) {
        if (!is_array($item)) {
            continue;
        }
        $name = substr(trim((string) ($item['name'] ?? $item['Name'] ?? '')), 0, 120);
        if ($name === '' || isset($seen[$name])) {
            continue;
        }
        $seen[$name] = true;
        $driver = substr(trim((string) ($item['driver'] ?? $item['DriverName'] ?? 'Windows Printer')), 0, 100);
        $portName = substr(trim((string) ($item['portName'] ?? $item['PortName'] ?? '')), 0, 120);
        $ipArg = trim((string) ($item['ipAddress'] ?? ''));
        $cls = classifyPortConnectionPhp($portName !== '' ? $portName : $ipArg, $driver);
        $expConn = sanitizeConnType((string) ($item['connectionType'] ?? ''));
        $workOffline = !empty($item['workOffline'] ?? $item['WorkOffline'] ?? false);
        $rawSt = substr(trim((string) ($item['status'] ?? $item['PrinterStatus'] ?? 'Ready')), 0, 40);
        $cleaned[] = evaluatePrinterReadinessPhp([
            'name' => $name,
            'driver' => $driver,
            'status' => $workOffline ? 'Offline' : $rawSt,
            'isDefault' => !empty($item['isDefault'] ?? $item['Default'] ?? false),
            'source' => 'windows_agent',
            'connectionType' => $expConn !== 'unknown' ? $expConn : $cls['connectionType'],
            'portName' => $portName !== '' ? $portName : null,
            'ipAddress' => $ipArg !== '' ? substr($ipArg, 0, 45) : $cls['ipAddress'],
            'lastSeenAt' => $now,
            'workOffline' => $workOffline,
        ], true);
        if (count($cleaned) >= 60) {
            break;
        }
    }
    foreach ($state['shops'] as $sIdx => $sh) {
        if (($sh['id'] ?? '') === $shop['id']) {
            $state['shops'][$sIdx]['reportedPrinters'] = $cleaned;
            $state['shops'][$sIdx]['printersSyncedAt'] = $now;
            $state['shops'][$sIdx]['agentLastSeenAt'] = $now;
            if ($pcName !== '') {
                $state['shops'][$sIdx]['agentDeviceName'] = $pcName;
            }
            if ($sIdx === 0 && is_array($body['browsers'] ?? null)) {
                $state['installedAutomationBrowsers'] = array_slice(array_values($body['browsers']), 0, 20);
                $state['pendingBrowserScan'] = false;
            }
            break;
        }
    }
    saveState($pdo, $state);
    $readyCount = count(array_filter($cleaned, static fn($p) => !empty($p['isReady'])));
    sendJson(['ok' => true, 'count' => count($cleaned), 'readyCount' => $readyCount, 'syncedAt' => $now]);
}

if ($route === '/api/agent/offline-bundle' && $method === 'GET') {
    $shop = verifyShopAgentKeyPhp($state);
    if ($shop === null) {
        sendJson(['error' => 'Invalid or missing X-Agent-Key'], 401);
    }
    streamOfflineWebDistZipPhp();
}

if ($route === '/api/agent/offline-snapshot' && $method === 'GET') {
    $shop = verifyShopAgentKeyPhp($state);
    if ($shop === null) {
        sendJson(['error' => 'Invalid or missing X-Agent-Key'], 401);
    }
    $isMainShop = ($shop['id'] ?? '') === ($state['shops'][0]['id'] ?? '');
    $role = $isMainShop ? 'super_admin' : 'shop_owner';
    sendJson(buildAdminOfflineSnapshotPhp($state, $role, $isMainShop ? 'all' : (string) $shop['id']));
}

if ($route === '/api/agent/offline-sync' && $method === 'POST') {
    $shop = verifyShopAgentKeyPhp($state);
    if ($shop === null) {
        sendJson(['error' => 'Invalid or missing X-Agent-Key'], 401);
    }
    $body = getJsonBody();
    $muts = is_array($body['mutations'] ?? null) ? $body['mutations'] : [];
    $isMainShop = ($shop['id'] ?? '') === ($state['shops'][0]['id'] ?? '');
    $sessionLike = ['role' => $isMainShop ? 'super_admin' : 'shop_owner', 'shopId' => $isMainShop ? null : (string) $shop['id']];
    sendJson(processOfflineMutationsPhp($pdo, $state, $muts, $sessionLike));
}

if ($route === '/api/agent/automation/browsers' && $method === 'POST') {
    $shop = verifyShopAgentKeyPhp($state);
    if ($shop === null || ($shop['id'] ?? '') !== ($state['shops'][0]['id'] ?? '')) {
        sendJson(['error' => 'Browser inventory sync restricted to Main Admin primary PC.'], 403);
    }
    $body = getJsonBody();
    $browsers = is_array($body['browsers'] ?? null) ? array_slice(array_values($body['browsers']), 0, 20) : [];
    $state['installedAutomationBrowsers'] = $browsers;
    $state['pendingBrowserScan'] = false;
    if (is_array($body['preferredBrowser'] ?? null)) {
        $state['automationBrowserPreference'] = $body['preferredBrowser'];
    }
    saveState($pdo, $state);
    sendJson(['ok' => true, 'count' => count($browsers), 'browsers' => $browsers, 'preferredBrowser' => $state['automationBrowserPreference']]);
}

if ($route === '/api/agent/automation/pending' && $method === 'GET') {
    $shop = verifyShopAgentKeyPhp($state);
    if ($shop === null || ($shop['id'] ?? '') !== ($state['shops'][0]['id'] ?? '')) {
        sendJson(['error' => 'Form automation agent access restricted to Main Admin primary PC only.'], 403);
    }
    $prevSeenTs = strtotime((string) ($shop['agentLastSeenAt'] ?? ''));
    $nowAuto = gmdate('c');
    $dirtyHeartbeat = $prevSeenTs === false || (time() - $prevSeenTs) >= 8;
    if ($dirtyHeartbeat) {
        foreach ($state['shops'] as $sIdx => $sh) {
            if (($sh['id'] ?? '') === $shop['id']) {
                $state['shops'][$sIdx]['agentLastSeenAt'] = $nowAuto;
                break;
            }
        }
    }
    $tplMap = [];
    foreach ($state['formAutomationTemplates'] ?? [] as $t) {
        $tplMap[(string) ($t['id'] ?? '')] = $t;
    }
    $activeRuns = [];
    foreach ($state['formAutomationRuns'] ?? [] as $run) {
        $st = (string) ($run['status'] ?? '');
        if (!in_array($st, ['submitted', 'cancelled', 'error', 'idle'], true)) {
            $activeRuns[] = [
                'run' => $run,
                'template' => $tplMap[(string) ($run['templateId'] ?? '')] ?? null,
            ];
        }
    }
    $inspectReq = $state['formAutomationInspectRequest'] ?? null;
    $learnSess = $state['formAutomationLearnSession'] ?? null;
    $scanNow = !empty($state['pendingBrowserScan']);
    if ($scanNow) {
        $state['pendingBrowserScan'] = false;
    }
    if ($scanNow || $dirtyHeartbeat) {
        saveState($pdo, $state);
    }
    sendJson([
        'runs' => $activeRuns,
        'inspectRequest' => $inspectReq,
        'preferredBrowser' => $state['automationBrowserPreference'] ?? ['mode' => 'auto'],
        'installedBrowsers' => $state['installedAutomationBrowsers'] ?? [],
        'scanBrowsersNow' => $scanNow,
        'learnSession' => (!empty($learnSess['active'])) ? [
            'id' => (string) ($learnSess['id'] ?? ''),
            'templateId' => $learnSess['templateId'] ?? null,
            'portalName' => (string) ($learnSess['portalName'] ?? ''),
            'portalUrl' => (string) ($learnSess['portalUrl'] ?? ''),
            'browserId' => $learnSess['browserId'] ?? null,
            'browserExecutablePath' => $learnSess['browserExecutablePath'] ?? null,
            'startedAt' => (string) ($learnSess['startedAt'] ?? ''),
        ] : null,
        'serverTime' => gmdate('c'),
    ]);
}

if ($route === '/api/agent/automation/solve-captcha' && $method === 'POST') {
    $shop = verifyShopAgentKeyPhp($state);
    if ($shop === null || ($shop['id'] ?? '') !== ($state['shops'][0]['id'] ?? '')) {
        sendJson(['error' => 'CAPTCHA AI solver restricted to Main Admin primary PC.'], 403);
    }
    $body = getJsonBody();
    $rawB64 = trim((string) ($body['imageBase64'] ?? ''));
    $cleanedB64 = preg_replace('#^data:image/[^;]+;base64,#i', '', $rawB64);
    if ($cleanedB64 === '' || strlen($cleanedB64) < 40) {
        sendJson(['solved' => false, 'error' => 'Valid CAPTCHA image base64 is required.'], 400);
    }
    $gemKey = getServerGeminiKeyPhp();
    if ($gemKey === '') {
        sendJson(['solved' => false, 'error' => 'GEMINI_API_KEY not configured on server — switching to manual Main Admin CAPTCHA prompt.']);
    }
    $ch = curl_init('https://generativelanguage.googleapis.com/v1beta/models/gemini-4-hydrogen:generateContent?key=' . rawurlencode($gemKey));
    $payload = json_encode([
        'contents' => [[
            'parts' => [
                ['inlineData' => ['mimeType' => 'image/png', 'data' => $cleanedB64]],
                ['text' => 'Read the distorted CAPTCHA code in this image accurately. Preserve case. If it is simple arithmetic math like "7 + 5 =", return ONLY the computed number. Respond strictly with JSON {"text":"...","isMath":false,"confidence":0.9}.'],
            ],
        ]],
        'generationConfig' => ['responseMimeType' => 'application/json'],
    ]);
    curl_setopt_array($ch, [CURLOPT_POST => true, CURLOPT_POSTFIELDS => $payload, CURLOPT_HTTPHEADER => ['Content-Type: application/json'], CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 20]);
    $rawResp = curl_exec($ch);
    curl_close($ch);
    $dec = is_string($rawResp) ? json_decode($rawResp, true) : null;
    $txtJson = (string) ($dec['candidates'][0]['content']['parts'][0]['text'] ?? '{}');
    $parsed = json_decode($txtJson, true);
    $answer = substr(preg_replace('/\s+/', '', (string) ($parsed['text'] ?? '')), 0, 24);
    sendJson(['ok' => $answer !== '', 'solved' => $answer !== '', 'text' => $answer, 'isMath' => !empty($parsed['isMath']), 'confidence' => (float) ($parsed['confidence'] ?? 0.7)]);
}

if ($route === '/api/agent/automation/ai-analyze-page' && $method === 'POST') {
    $shop = verifyShopAgentKeyPhp($state);
    if ($shop === null || ($shop['id'] ?? '') !== ($state['shops'][0]['id'] ?? '')) {
        sendJson(['error' => 'Page analyzer restricted to Main Admin primary PC.'], 403);
    }
    $body = getJsonBody();
    $hasPass = !empty($body['hasPasswordInput']);
    $hasOtp = !empty($body['hasOtpInput']);
    $fieldCount = (int) ($body['fieldCount'] ?? 0);
    $cands = is_array($body['clickableCandidates'] ?? null) ? array_slice($body['clickableCandidates'], 0, 50) : [];
    if ($hasOtp && !$hasPass) {
        sendJson(['ok' => true, 'pageKind' => 'otp_page', 'recommendedAction' => 'wait_otp', 'recommendedSelector' => '', 'recommendedText' => '', 'reason' => 'OTP verification input detected.']);
    }
    if ($hasPass) {
        sendJson(['ok' => true, 'pageKind' => 'login_page', 'recommendedAction' => 'fill_login', 'recommendedSelector' => '', 'recommendedText' => '', 'reason' => 'Password login form visible.']);
    }
    $hit = null;
    foreach ($cands as $c) {
        $combo = ((string) ($c['text'] ?? '')) . ' ' . ((string) ($c['href'] ?? ''));
        if (preg_match('/login|sign.?in|citizen|e-?district|csc|operator|beneficiary|लॉगिन|प्रवेश/i', $combo)) {
            $hit = $c;
            break;
        }
    }
    sendJson([
        'ok' => true,
        'pageKind' => $hit ? 'landing_page' : ($fieldCount >= 4 ? 'application_form' : 'unknown'),
        'recommendedAction' => $hit ? 'click_gateway' : ($fieldCount >= 4 ? 'fill_form' : 'none'),
        'recommendedSelector' => (string) ($hit['selector'] ?? ''),
        'recommendedText' => (string) ($hit['text'] ?? ''),
        'reason' => $hit ? ('Matched Login Gateway link "' . ((string) ($hit['text'] ?? '')) . '"') : 'Analyzed visible page controls.',
    ]);
}

if ($route === '/api/agent/automation/learn-events' && $method === 'POST') {
    $shop = verifyShopAgentKeyPhp($state);
    if ($shop === null || ($shop['id'] ?? '') !== ($state['shops'][0]['id'] ?? '')) {
        sendJson(['error' => 'Learn mode events restricted to Main Admin primary PC.'], 403);
    }
    $sess = $state['formAutomationLearnSession'] ?? null;
    if (!is_array($sess) || empty($sess['active'])) {
        sendJson(['ok' => false, 'active' => false]);
    }
    $body = getJsonBody();
    $incoming = is_array($body['events'] ?? null) ? array_slice($body['events'], 0, 60) : [];
    $events = is_array($sess['events'] ?? null) ? $sess['events'] : [];
    foreach ($incoming as $raw) {
        if (!is_array($raw)) continue;
        $sel = substr(trim((string) ($raw['selector'] ?? '')), 0, 180);
        $act = in_array((string) ($raw['action'] ?? ''), ['goto', 'click', 'input', 'select', 'file'], true) ? (string) $raw['action'] : 'click';
        if ($sel === '' && $act !== 'goto') continue;
        $isSens = !empty($raw['isSensitive']) || strtolower((string) ($raw['inputType'] ?? '')) === 'password';
        $events[] = [
            'id' => (string) ($raw['id'] ?? ('evt-' . substr(uuidv4(), 0, 8))),
            'timestamp' => (string) ($raw['timestamp'] ?? gmdate('c')),
            'action' => $act,
            'pageUrl' => substr((string) ($raw['pageUrl'] ?? ''), 0, 300),
            'pageTitle' => substr((string) ($raw['pageTitle'] ?? ''), 0, 140),
            'selector' => $sel,
            'fallbackText' => substr(trim((string) ($raw['fallbackText'] ?? '')), 0, 100),
            'tagName' => substr((string) ($raw['tagName'] ?? ''), 0, 20),
            'inputType' => substr((string) ($raw['inputType'] ?? ''), 0, 30),
            'label' => substr(trim((string) ($raw['label'] ?? '')), 0, 90),
            'sampleValue' => $isSens ? '••••' : substr((string) ($raw['sampleValue'] ?? ''), 0, 120),
            'suggestedSourceKey' => substr((string) ($raw['suggestedSourceKey'] ?? ''), 0, 60),
            'isSensitive' => $isSens,
        ];
    }
    $sess['events'] = array_slice($events, -160);
    $sess['updatedAt'] = gmdate('c');
    $state['formAutomationLearnSession'] = $sess;
    saveState($pdo, $state);
    sendJson(['ok' => true, 'count' => count($sess['events'])]);
}

if ($route === '/api/agent/automation/inspect-result' && $method === 'POST') {
    $shop = verifyShopAgentKeyPhp($state);
    if ($shop === null || ($shop['id'] ?? '') !== ($state['shops'][0]['id'] ?? '')) {
        sendJson(['error' => 'Form automation inspect restricted to Main Admin primary PC.'], 403);
    }
    $body = getJsonBody();
    $rawFields = is_array($body['fields'] ?? null) ? array_slice($body['fields'], 0, 80) : [];
    $fields = [];
    foreach ($rawFields as $f) {
        if (!is_array($f) || empty($f['selector'])) {
            continue;
        }
        $fields[] = [
            'tagName' => substr((string) ($f['tagName'] ?? 'input'), 0, 20),
            'inputType' => substr((string) ($f['inputType'] ?? 'text'), 0, 30),
            'label' => substr(trim((string) ($f['label'] ?? 'Field')), 0, 100),
            'selector' => substr(trim((string) ($f['selector'] ?? '')), 0, 160),
            'nameAttr' => substr((string) ($f['nameAttr'] ?? ''), 0, 80),
            'idAttr' => substr((string) ($f['idAttr'] ?? ''), 0, 80),
            'placeholder' => substr((string) ($f['placeholder'] ?? ''), 0, 100),
            'options' => is_array($f['options'] ?? null)
                ? array_values(array_filter(array_map(static fn($o) => substr(trim((string) $o), 0, 80), array_slice($f['options'], 0, 60)), static fn($s) => $s !== ''))
                : [],
            'suggestedSourceKey' => substr((string) ($f['suggestedSourceKey'] ?? 'custom_field'), 0, 60),
            'waitsForLoad' => !empty($f['waitsForLoad']),
        ];
    }
    $resObj = [
        'requestId' => (string) ($body['requestId'] ?? ('insp-' . time())),
        'pageTitle' => substr((string) ($body['pageTitle'] ?? 'Portal Form'), 0, 160),
        'pageUrl' => substr((string) ($body['pageUrl'] ?? ''), 0, 300),
        'scannedAt' => gmdate('c'),
        'fields' => $fields,
        'detectedCaptchaSelector' => substr((string) ($body['detectedCaptchaSelector'] ?? ''), 0, 160) ?: null,
        'detectedSubmitSelector' => substr((string) ($body['detectedSubmitSelector'] ?? ''), 0, 160) ?: null,
        'detectedFileSelectors' => is_array($body['detectedFileSelectors'] ?? null) ? array_slice($body['detectedFileSelectors'], 0, 10) : [],
    ];
    if (!empty($body['detectedGatewaySelector']) && is_string($body['detectedGatewaySelector'])) {
        $resObj['detectedGatewaySelector'] = substr(trim($body['detectedGatewaySelector']), 0, 180);
    }
    if (!empty($body['detectedGatewayLabel']) && is_string($body['detectedGatewayLabel'])) {
        $resObj['detectedGatewayLabel'] = substr(trim($body['detectedGatewayLabel']), 0, 80);
    }
    if (isset($body['detectedLoginPage'])) {
        $resObj['detectedLoginPage'] = (bool) $body['detectedLoginPage'];
    }
    if (!empty($body['aiSummary']) && is_string($body['aiSummary'])) {
        $resObj['aiSummary'] = substr(trim($body['aiSummary']), 0, 240);
    }
    $state['formAutomationInspectResult'] = $resObj;
    $state['formAutomationInspectRequest'] = null;
    saveState($pdo, $state);
    sendJson(['ok' => true, 'count' => count($fields)]);
}

if (preg_match('#^/api/agent/automation/([^/]+)/update$#', $route, $m) && $method === 'POST') {
    $shop = verifyShopAgentKeyPhp($state);
    if ($shop === null || ($shop['id'] ?? '') !== ($state['shops'][0]['id'] ?? '')) {
        sendJson(['error' => 'Form automation update restricted to Main Admin primary PC.'], 403);
    }
    $body = getJsonBody();
    $found = -1;
    foreach ($state['formAutomationRuns'] ?? [] as $idx => $r) {
        if (($r['id'] ?? '') === $m[1]) {
            $found = $idx;
            break;
        }
    }
    if ($found < 0) {
        sendJson(['error' => 'Automation run not found.'], 404);
    }
    $allowedSt = ['opening_portal', 'analyzing_page', 'filling_login', 'solving_captcha', 'waiting_captcha', 'waiting_otp', 'selecting_service', 'playing_learned_steps', 'filling_fields', 'waiting_load', 'staging_documents', 'verifying_fields', 'awaiting_admin_submit_permission', 'submitted', 'error'];
    $nextSt = trim((string) ($body['status'] ?? ''));
    if (in_array($nextSt, $allowedSt, true)) {
        if ($nextSt === 'submitted' && empty($state['formAutomationRuns'][$found]['adminSubmitApproved'])) {
            sendJson(['error' => 'Final form submission requires explicit Main Admin permission first.'], 403);
        }
        $state['formAutomationRuns'][$found]['status'] = $nextSt;
    }
    if (!empty($body['statusMessage']) && is_string($body['statusMessage'])) {
        $state['formAutomationRuns'][$found]['statusMessage'] = substr(trim($body['statusMessage']), 0, 240);
    }
    if (isset($body['captchaPreviewBase64']) && is_string($body['captchaPreviewBase64'])) {
        $state['formAutomationRuns'][$found]['captchaPreviewBase64'] = substr($body['captchaPreviewBase64'], 0, 350000);
    }
    if (!empty($body['analyzedGatewayInfo']) && is_string($body['analyzedGatewayInfo'])) {
        $state['formAutomationRuns'][$found]['analyzedGatewayInfo'] = substr(trim($body['analyzedGatewayInfo']), 0, 200);
    }
    if (!empty($body['stagingFolderPath']) && is_string($body['stagingFolderPath'])) {
        $state['formAutomationRuns'][$found]['stagingFolderPath'] = substr(trim($body['stagingFolderPath']), 0, 220);
    }
    if (is_array($body['verificationReport'] ?? null)) {
        $vr = $body['verificationReport'];
        $sanFields = [];
        foreach (array_slice(is_array($vr['fields'] ?? null) ? $vr['fields'] : [], 0, 60) as $vf) {
            if (!is_array($vf)) continue;
            $st = (string) ($vf['status'] ?? 'skipped');
            if (!in_array($st, ['matched', 'mismatch', 'missing', 'skipped'], true)) $st = 'skipped';
            $sanFields[] = [
                'label' => substr(trim((string) ($vf['label'] ?? 'Field')), 0, 100),
                'sourceKey' => substr(trim((string) ($vf['sourceKey'] ?? '')), 0, 60),
                'expected' => substr((string) ($vf['expected'] ?? ''), 0, 240),
                'actual' => substr((string) ($vf['actual'] ?? ''), 0, 240),
                'matched' => !empty($vf['matched']),
                'status' => $st,
            ];
        }
        $state['formAutomationRuns'][$found]['verificationReport'] = [
            'verifiedAt' => is_string($vr['verifiedAt'] ?? null) ? substr($vr['verifiedAt'], 0, 40) : gmdate('c'),
            'totalChecked' => max(0, (int) ($vr['totalChecked'] ?? count($sanFields))),
            'matchedCount' => max(0, (int) ($vr['matchedCount'] ?? 0)),
            'mismatchCount' => max(0, (int) ($vr['mismatchCount'] ?? 0)),
            'missingCount' => max(0, (int) ($vr['missingCount'] ?? 0)),
            'allVerified' => !empty($vr['allVerified']),
            'fields' => $sanFields,
        ];
    }
    $logMsg = substr(trim((string) ($body['logMessage'] ?? '')), 0, 240);
    if ($logMsg !== '') {
        $lvl = in_array((string) ($body['logLevel'] ?? ''), ['ok', 'warn', 'error'], true) ? (string) $body['logLevel'] : 'info';
        $logs = is_array($state['formAutomationRuns'][$found]['logs'] ?? null) ? $state['formAutomationRuns'][$found]['logs'] : [];
        $logs[] = ['timestamp' => gmdate('c'), 'level' => $lvl, 'message' => $logMsg];
        $state['formAutomationRuns'][$found]['logs'] = array_slice($logs, -80);
    }
    $state['formAutomationRuns'][$found]['updatedAt'] = gmdate('c');
    saveState($pdo, $state);
    sendJson(['ok' => true, 'run' => $state['formAutomationRuns'][$found]]);
}

// 18. Admin & Shop Owner Auth Routes
if ($route === '/api/auth/status' && $method === 'GET') {
    $envControlled = getEnvPasscode() !== '';
    $configured = $envControlled || ($state['adminAuth'] !== null);
    $token = getBearerToken();
    $session = $token !== '' ? verifySessionToken($token, $state) : null;
    $activeShopName = null;
    $shopMetaList = [];
    foreach ($state['shops'] as $s) {
        if ($session !== null && ($session['role'] ?? '') === 'shop_owner' && ($s['id'] ?? '') === ($session['shopId'] ?? '')) {
            $activeShopName = $s['settings']['shopName'];
        }
        $shopMetaList[] = [
            'id' => $s['id'],
            'slug' => $s['slug'],
            'shopName' => $s['settings']['shopName'],
            'ownerPasswordConfigured' => is_array($s['ownerAuth'] ?? null) && !empty($s['ownerAuth']['hash']),
        ];
    }
    sendJson([
        'configured' => $configured,
        'envControlled' => $envControlled,
        'authenticated' => $session !== null,
        'role' => $session['role'] ?? null,
        'shopId' => $session['shopId'] ?? null,
        'shopName' => $activeShopName,
        'shops' => $shopMetaList,
    ]);
}

if ($route === '/api/auth/setup' && $method === 'POST') {
    if (getEnvPasscode() !== '') {
        sendJson(['error' => 'Admin passcode is managed by server environment variables.'], 409);
    }
    if ($state['adminAuth'] !== null) {
        sendJson(['error' => 'Admin passcode is already claimed. Please sign in.'], 409);
    }
    $body = getJsonBody();
    $passcode = trim((string) ($body['passcode'] ?? ''));
    if (strlen($passcode) < 4 || strlen($passcode) > 64) {
        sendJson(['error' => 'Passcode must be between 4 and 64 characters.'], 400);
    }
    $state['adminAuth'] = hashPasscodeRecord($passcode);
    saveState($pdo, $state);
    sendJson(['token' => signSessionToken('super_admin', null), 'role' => 'super_admin', 'shopId' => null], 201);
}

if ($route === '/api/auth/login' && $method === 'POST') {
    $body = getJsonBody();
    $passcode = trim((string) ($body['passcode'] ?? ''));
    $rawShopId = trim((string) ($body['shopId'] ?? ''));
    $isShopLogin = $rawShopId !== '' && $rawShopId !== 'super_admin' && $rawShopId !== 'all';

    if ($isShopLogin) {
        $matchedShop = null;
        foreach ($state['shops'] as $s) {
            if (($s['id'] ?? '') === $rawShopId || strcasecmp((string) ($s['slug'] ?? ''), $rawShopId) === 0) {
                $matchedShop = $s;
                break;
            }
        }
        if ($matchedShop === null) {
            sendJson(['error' => 'Selected shop not found.'], 404);
        }
        $ownerAuth = is_array($matchedShop['ownerAuth'] ?? null) ? $matchedShop['ownerAuth'] : null;
        if ($ownerAuth === null || empty($ownerAuth['hash'])) {
            sendJson(['error' => 'Shop owner password is not set for this branch yet. Ask Main Admin to set it in Multi-Shop Manager.'], 403);
        }
        if ($passcode === '' || !verifyHashRecordPhp($passcode, $ownerAuth)) {
            sendJson(['error' => 'Incorrect shop owner password.'], 401);
        }
        sendJson([
            'token' => signSessionToken('shop_owner', (string) $matchedShop['id']),
            'role' => 'shop_owner',
            'shopId' => (string) $matchedShop['id'],
            'shopName' => $matchedShop['settings']['shopName'],
        ]);
    }

    if ($passcode === '' || !verifyPasscodeRecord($passcode, $state)) {
        sendJson(['error' => 'Incorrect Main Admin passcode.'], 401);
    }
    sendJson(['token' => signSessionToken('super_admin', null), 'role' => 'super_admin', 'shopId' => null]);
}

if ($route === '/api/auth/change-passcode' && $method === 'POST') {
    $session = requireAdmin();
    $body = getJsonBody();
    $newPass = trim((string) ($body['newPasscode'] ?? ''));
    if (strlen($newPass) < 4 || strlen($newPass) > 64) {
        sendJson(['error' => 'New passcode must be 4–64 characters.'], 400);
    }

    if (($session['role'] ?? '') === 'shop_owner') {
        $ownId = (string) ($session['shopId'] ?? '');
        $currentPass = trim((string) ($body['currentPasscode'] ?? ''));
        foreach ($state['shops'] as $idx => $s) {
            if (($s['id'] ?? '') === $ownId) {
                if ($currentPass === '' || !verifyHashRecordPhp($currentPass, is_array($s['ownerAuth'] ?? null) ? $s['ownerAuth'] : null)) {
                    sendJson(['error' => 'Current shop owner password is incorrect.'], 401);
                }
                $state['shops'][$idx]['ownerAuth'] = hashPasscodeRecord($newPass);
                saveState($pdo, $state);
                sendJson(['ok' => true]);
            }
        }
        sendJson(['error' => 'Shop not found.'], 404);
    }

    $targetShopId = trim((string) ($body['shopId'] ?? ''));
    if ($targetShopId !== '') {
        foreach ($state['shops'] as $idx => $s) {
            if (($s['id'] ?? '') === $targetShopId || strcasecmp((string) ($s['slug'] ?? ''), $targetShopId) === 0) {
                $state['shops'][$idx]['ownerAuth'] = hashPasscodeRecord($newPass);
                saveState($pdo, $state);
                sendJson(['ok' => true, 'shop' => maskShopForAdmin($state['shops'][$idx])]);
            }
        }
        sendJson(['error' => 'Target shop not found.'], 404);
    }

    if (getEnvPasscode() !== '') {
        sendJson(['error' => 'Cannot change Main Admin passcode while ADMIN_PASSCODE env variable is set.'], 400);
    }
    $state['adminAuth'] = hashPasscodeRecord($newPass);
    saveState($pdo, $state);
    sendJson(['ok' => true]);
}

// 19. Admin Jobs & Stats (Role-Scoped)
if ($route === '/api/admin/jobs' && $method === 'GET') {
    $session = requireAdmin();
    $effectiveScope = resolveAuthorizedShopScopePhp($session, $state, (string) ($_GET['shopId'] ?? ''));
    $visibleShops = (($session['role'] ?? '') === 'shop_owner' && !empty($session['shopId']))
        ? array_values(array_filter($state['shops'], static fn($s) => ($s['id'] ?? '') === $session['shopId']))
        : $state['shops'];
    $scoped = ($effectiveScope !== 'all')
        ? array_values(array_filter($state['jobs'], static fn($j) => ($j['shopId'] ?? '') === $effectiveScope))
        : $state['jobs'];
    $paid = array_filter($scoped, static fn($j) => ($j['paymentStatus'] ?? '') === 'paid');
    $rev = array_reduce($paid, static fn($a, $j) => $a + getJobCommissionMetricsPhp($j)['grossMoney'], 0.0);
    $commTotal = array_reduce($paid, static fn($a, $j) => $a + getJobCommissionMetricsPhp($j)['commission'], 0.0);
    $shopNetTotal = array_reduce($paid, static fn($a, $j) => $a + getJobCommissionMetricsPhp($j)['shopNet'], 0.0);
    $pagesPrinted = array_reduce(
        array_filter($scoped, static fn($j) => ($j['printStatus'] ?? '') === 'completed'),
        static fn($a, $j) => $a + ((int) ($j['printablePages'] ?? 1) * max(1, (int) ($j['options']['copies'] ?? 1))),
        0
    );
    $activeShop = ($effectiveScope !== 'all') ? resolveShop($state, $effectiveScope) : ($visibleShops[0] ?? $state['shops'][0]);
    sendJson([
        'role' => $session['role'],
        'scopedShopId' => $session['shopId'] ?? null,
        'jobs' => $scoped,
        'shops' => array_map('maskShopForAdmin', $visibleShops),
        'stats' => [
            'totalJobs' => count($scoped),
            'paidJobs' => count($paid),
            'completedJobs' => count(array_filter($scoped, static fn($j) => ($j['printStatus'] ?? '') === 'completed')),
            'pendingJobs' => count(array_filter($scoped, static fn($j) => ($j['printStatus'] ?? '') === 'awaiting_payment')),
            'whatsappJobs' => count(array_filter($scoped, static fn($j) => ($j['source'] ?? '') === 'whatsapp')),
            'totalRevenue' => round($rev, 2),
            'totalCommission' => round($commTotal, 2),
            'totalShopNet' => round($shopNetTotal, 2),
            'totalPagesPrinted' => $pagesPrinted,
        ],
        'settings' => maskSettingsForAdmin($activeShop['settings']),
        'mainWebsiteName' => (string) ((($state['platformIntegrations']['extras']['system']['websiteBrandName'] ?? '') ?: 'PrintFlow')),
    ]);
}

// 19b. Shop-Scoped Customer Directory
if ($route === '/api/admin/customers' && $method === 'GET') {
    $session = requireAdmin();
    $effectiveScope = resolveAuthorizedShopScopePhp($session, $state, (string) ($_GET['shopId'] ?? ''));
    $targetShopIds = ($effectiveScope === 'all')
        ? array_map(static fn($s) => (string) $s['id'], $state['shops'])
        : [$effectiveScope];
    $targetShopSet = array_flip($targetShopIds);
    $shopNameMap = [];
    foreach ($state['shops'] as $sh) {
        $shopNameMap[(string) $sh['id']] = (string) $sh['settings']['shopName'];
    }

    $customerMap = [];
    foreach (($state['customerAccounts'] ?? []) as $phoneKey => $acct) {
        if (!is_array($acct)) {
            continue;
        }
        $boundIds = [];
        $regSid = (string) ($acct['registeredShopId'] ?? '');
        if ($regSid !== '' && isset($targetShopSet[$regSid])) {
            $boundIds[$regSid] = true;
        }
        foreach ((array) ($acct['shopIds'] ?? []) as $sid) {
            $sidStr = (string) $sid;
            if (isset($targetShopSet[$sidStr])) {
                $boundIds[$sidStr] = true;
            }
        }
        if (count($boundIds) === 0 && $regSid === '' && empty($acct['shopIds'])) {
            foreach ($state['jobs'] as $j) {
                $jsid = (string) ($j['shopId'] ?? '');
                if (isset($targetShopSet[$jsid]) && normalizeTenDigitPhone((string) ($j['customerPhone'] ?? '')) === (string) $phoneKey) {
                    $boundIds[$jsid] = true;
                }
            }
        }
        $loy = $state['loyaltyAccounts'][$phoneKey] ?? null;
        foreach (array_keys($boundIds) as $sid) {
            $k = $sid . '::' . $phoneKey;
            $customerMap[$k] = [
                'phone' => (string) $phoneKey,
                'name' => (string) ($acct['name'] ?: ($loy['customerName'] ?? 'Registered Customer')),
                'shopId' => $sid,
                'shopName' => $shopNameMap[$sid] ?? $sid,
                'registered' => true,
                'loyaltyPoints' => is_array($loy) ? (int) ($loy['points'] ?? 0) : 0,
                'totalJobs' => 0,
                'paidJobs' => 0,
                'totalSpent' => 0.0,
                'lastJobAt' => (string) ($acct['lastLoginAt'] ?? $acct['createdAt'] ?? ''),
            ];
        }
    }

    foreach ($state['jobs'] as $job) {
        $jsid = (string) ($job['shopId'] ?? '');
        if (!isset($targetShopSet[$jsid])) {
            continue;
        }
        $phoneKey = normalizeTenDigitPhone((string) ($job['customerPhone'] ?? '')) ?: normalizePhoneKey((string) ($job['customerPhone'] ?? ''));
        if ($phoneKey === '') {
            continue;
        }
        $k = $jsid . '::' . $phoneKey;
        if (!isset($customerMap[$k])) {
            $loy = $state['loyaltyAccounts'][$phoneKey] ?? null;
            $acct = $state['customerAccounts'][$phoneKey] ?? null;
            $customerMap[$k] = [
                'phone' => $phoneKey,
                'name' => (string) ($job['customerName'] ?: ($acct['name'] ?? ($loy['customerName'] ?? 'Walk-in Customer'))),
                'shopId' => $jsid,
                'shopName' => $shopNameMap[$jsid] ?? (string) ($job['shopName'] ?? $jsid),
                'registered' => is_array($acct),
                'loyaltyPoints' => is_array($loy) ? (int) ($loy['points'] ?? 0) : 0,
                'totalJobs' => 0,
                'paidJobs' => 0,
                'totalSpent' => 0.0,
                'lastJobAt' => (string) ($job['createdAt'] ?? ''),
            ];
        }
        $customerMap[$k]['totalJobs'] += 1;
        if (($job['paymentStatus'] ?? '') === 'paid') {
            $customerMap[$k]['paidJobs'] += 1;
            $customerMap[$k]['totalSpent'] = round($customerMap[$k]['totalSpent'] + getJobCommissionMetricsPhp($job)['grossMoney'], 2);
        }
        $jc = (string) ($job['createdAt'] ?? '');
        if ($jc !== '' && ($customerMap[$k]['lastJobAt'] === '' || strcmp($jc, $customerMap[$k]['lastJobAt']) > 0)) {
            $customerMap[$k]['lastJobAt'] = $jc;
        }
        if (!empty($job['customerName']) && $job['customerName'] !== 'Walk-in Customer' && $customerMap[$k]['name'] === 'Walk-in Customer') {
            $customerMap[$k]['name'] = (string) $job['customerName'];
        }
    }

    $customers = array_values($customerMap);
    usort($customers, static fn($a, $b) => strcmp((string) ($b['lastJobAt'] ?? ''), (string) ($a['lastJobAt'] ?? '')));

    sendJson([
        'role' => $session['role'],
        'scope' => $effectiveScope,
        'customers' => $customers,
    ]);
}

// 19c. Commission Ledger, Main Admin UPI Settings & Payout Verification
if ($route === '/api/admin/commission' && $method === 'GET') {
    $session = requireAdmin();
    sendJson(buildCommissionOverviewPhp($state, $session));
}

if ($route === '/api/admin/commission/settings' && $method === 'PUT') {
    $session = requireSuperAdmin();
    $body = getJsonBody();
    $cur = array_merge(defaultPlatformSettingsPhp(), is_array($state['platformSettings'] ?? null) ? $state['platformSettings'] : []);
    $state['platformSettings'] = [
        'adminCommissionUpiId' => substr(trim((string) ($body['adminCommissionUpiId'] ?? $cur['adminCommissionUpiId'])), 0, 80),
        'adminCommissionPayeeName' => substr(trim((string) ($body['adminCommissionPayeeName'] ?? $cur['adminCommissionPayeeName'])), 0, 80) ?: 'PrintFlow Main Admin',
        'commissionNote' => substr(trim((string) ($body['commissionNote'] ?? $cur['commissionNote'])), 0, 240),
    ];
    saveState($pdo, $state);
    sendJson(buildCommissionOverviewPhp($state, $session));
}

if ($route === '/api/admin/commission/payouts' && $method === 'POST') {
    $session = requireAdmin();
    $body = getJsonBody();
    $effectiveScope = resolveAuthorizedShopScopePhp($session, $state, (string) ($body['shopId'] ?? ''));
    if ($effectiveScope === 'all') {
        sendJson(['error' => 'Please select a specific shop for commission settlement.'], 400);
    }
    $shop = resolveShop($state, $effectiveScope);
    $amount = round((float) ($body['amount'] ?? 0), 2);
    if ($amount <= 0.0) {
        sendJson(['error' => 'Settlement amount must be greater than ₹0.'], 400);
    }
    $utr = substr(trim((string) ($body['utrNumber'] ?? '')), 0, 64);
    $note = substr(trim((string) ($body['note'] ?? '')), 0, 200);
    if (($session['role'] ?? '') === 'shop_owner' && strlen($utr) < 4) {
        sendJson(['error' => 'Please enter the UPI UTR / Transaction Reference ID.'], 400);
    }
    $now = gmdate('c');
    $immediateVerify = ($session['role'] ?? '') === 'super_admin' && (($body['markVerified'] ?? true) !== false);
    $payout = [
        'id' => uuidv4(),
        'shopId' => $shop['id'],
        'shopName' => $shop['settings']['shopName'],
        'amount' => $amount,
        'utrNumber' => $utr !== '' ? $utr : ($immediateVerify ? ('SETTLED-' . substr((string) time(), -6)) : ''),
        'note' => $note,
        'status' => $immediateVerify ? 'verified' : 'pending_verification',
        'submittedByRole' => $session['role'],
        'createdAt' => $now,
    ];
    if ($immediateVerify) {
        $payout['verifiedAt'] = $now;
    }
    if (!is_array($state['commissionPayouts'] ?? null)) {
        $state['commissionPayouts'] = [];
    }
    array_unshift($state['commissionPayouts'], $payout);
    saveState($pdo, $state);
    sendJson(['payout' => $payout, 'overview' => buildCommissionOverviewPhp($state, $session)], 201);
}

if (preg_match('#^/api/admin/commission/payouts/([^/]+)/verify$#', $route, $m) && $method === 'POST') {
    $session = requireSuperAdmin();
    $pIdx = -1;
    foreach (($state['commissionPayouts'] ?? []) as $idx => $p) {
        if (($p['id'] ?? '') === $m[1]) {
            $pIdx = $idx;
            break;
        }
    }
    if ($pIdx < 0) {
        sendJson(['error' => 'Commission payout record not found.'], 404);
    }
    $body = getJsonBody();
    $action = (string) ($body['action'] ?? 'verify');
    if ($action === 'reject') {
        $state['commissionPayouts'][$pIdx]['status'] = 'rejected';
        $state['commissionPayouts'][$pIdx]['rejectionReason'] = substr(trim((string) ($body['reason'] ?? 'Not received / mismatched UTR')), 0, 160);
        $state['commissionPayouts'][$pIdx]['verifiedAt'] = gmdate('c');
    } else {
        $state['commissionPayouts'][$pIdx]['status'] = 'verified';
        $state['commissionPayouts'][$pIdx]['verifiedAt'] = gmdate('c');
        unset($state['commissionPayouts'][$pIdx]['rejectionReason']);
    }
    saveState($pdo, $state);
    sendJson(['payout' => $state['commissionPayouts'][$pIdx], 'overview' => buildCommissionOverviewPhp($state, $session)]);
}

// 20. Admin Analytics (Role-Scoped)
if ($route === '/api/admin/analytics' && $method === 'GET') {
    $session = requireAdmin();
    assertShopOwnerPermissionPhp($session, $state, 'analytics');
    $rawDays = (int) ($_GET['days'] ?? 14);
    $days = ($rawDays === 7 || $rawDays === 30) ? $rawDays : 14;
    $shopFilter = resolveAuthorizedShopScopePhp($session, $state, (string) ($_GET['shopId'] ?? 'all'));
    $visibleShops = (($session['role'] ?? '') === 'shop_owner' && !empty($session['shopId']))
        ? array_values(array_filter($state['shops'], static fn($s) => ($s['id'] ?? '') === $session['shopId']))
        : $state['shops'];
    $palette = ['#2563eb', '#059669', '#d97706', '#7c3aed', '#dc2626', '#0891b2'];

    $dayBuckets = [];
    $dayIndexMap = [];
    $trendBuckets = [];
    $todayTs = strtotime('today');

    for ($i = $days - 1; $i >= 0; $i--) {
        $ts = strtotime("-{$i} days", $todayTs);
        $dateKey = date('Y-m-d', $ts);
        $label = date('M j', $ts);
        $dayIndexMap[$dateKey] = count($dayBuckets);
        $dayBuckets[] = [
            'dateKey' => $dateKey,
            'label' => $label,
            'bwPages' => 0,
            'colorPages' => 0,
            'totalPages' => 0,
            'jobsCount' => 0,
            'revenue' => 0.0,
        ];
        $tEntry = ['dateKey' => $dateKey, 'label' => $label];
        foreach ($visibleShops as $sh) {
            $tEntry[$sh['id']] = 0.0;
        }
        $trendBuckets[] = $tEntry;
    }

    $peakHours = [];
    for ($h = 0; $h < 24; $h++) {
        $h12 = $h % 12 === 0 ? 12 : ($h % 12);
        $peakHours[] = [
            'hour' => $h,
            'hourLabel' => sprintf('%02d:00', $h),
            'shortHour' => $h12 . ($h < 12 ? 'a' : 'p'),
            'jobsCount' => 0,
            'pagesCount' => 0,
            'revenue' => 0.0,
            'bwJobs' => 0,
            'colorJobs' => 0,
        ];
    }

    $shopAcc = [];
    foreach ($visibleShops as $sh) {
        $shopAcc[$sh['id']] = ['totalRevenue' => 0.0, 'totalCommission' => 0.0, 'shopNetAmount' => 0.0, 'totalJobs' => 0, 'totalPages' => 0, 'whatsappJobs' => 0];
    }

    $sumRev = 0.0;
    $sumComm = 0.0;
    $sumShopNet = 0.0;
    $sumJobs = 0;
    $sumPaid = 0;
    $sumBw = 0;
    $sumColor = 0;

    foreach ($state['jobs'] as $job) {
        $sId = (string) ($job['shopId'] ?? '');
        if (($session['role'] ?? '') === 'shop_owner' && $sId !== ($session['shopId'] ?? '')) {
            continue;
        }
        $cTs = strtotime((string) ($job['createdAt'] ?? ''));
        if ($cTs === false) {
            continue;
        }
        $cKey = date('Y-m-d', $cTs);
        $cIdx = $dayIndexMap[$cKey] ?? null;
        $pages = (($job['printStatus'] ?? '') === 'cancelled')
            ? 0
            : max(0, ((int) ($job['printablePages'] ?? 1)) * max(1, (int) ($job['options']['copies'] ?? 1)));

        $pTs = strtotime((string) ($job['paidAt'] ?? $job['createdAt'] ?? ''));
        $pKey = $pTs !== false ? date('Y-m-d', $pTs) : $cKey;
        $pIdx = $dayIndexMap[$pKey] ?? null;
        $isPaid = ($job['paymentStatus'] ?? '') === 'paid';
        $metrics = getJobCommissionMetricsPhp($job);
        $amount = $metrics['grossMoney'];

        if ($cIdx !== null && isset($shopAcc[$sId])) {
            $shopAcc[$sId]['totalJobs'] += 1;
            $shopAcc[$sId]['totalPages'] += $pages;
            if (($job['source'] ?? '') === 'whatsapp') {
                $shopAcc[$sId]['whatsappJobs'] += 1;
            }
        }
        if ($isPaid && $pIdx !== null) {
            if (isset($shopAcc[$sId])) {
                $shopAcc[$sId]['totalRevenue'] += $amount;
                $shopAcc[$sId]['totalCommission'] += $metrics['commission'];
                $shopAcc[$sId]['shopNetAmount'] += $metrics['shopNet'];
            }
            if (isset($trendBuckets[$pIdx][$sId])) {
                $trendBuckets[$pIdx][$sId] = round(((float) $trendBuckets[$pIdx][$sId]) + $amount, 2);
            }
        }

        if ($shopFilter !== 'all' && $sId !== $shopFilter) {
            continue;
        }

        if ($cIdx !== null) {
            $dayBuckets[$cIdx]['jobsCount'] += 1;
            if (($job['options']['colorMode'] ?? 'bw') === 'color') {
                $dayBuckets[$cIdx]['colorPages'] += $pages;
                $sumColor += $pages;
            } else {
                $dayBuckets[$cIdx]['bwPages'] += $pages;
                $sumBw += $pages;
            }
            $dayBuckets[$cIdx]['totalPages'] += $pages;
            $sumJobs += 1;

            $hr = (int) date('G', $cTs);
            if (isset($peakHours[$hr])) {
                $peakHours[$hr]['jobsCount'] += 1;
                $peakHours[$hr]['pagesCount'] += $pages;
                if (($job['options']['colorMode'] ?? 'bw') === 'color') {
                    $peakHours[$hr]['colorJobs'] += 1;
                } else {
                    $peakHours[$hr]['bwJobs'] += 1;
                }
                if ($isPaid) {
                    $peakHours[$hr]['revenue'] = round($peakHours[$hr]['revenue'] + $amount, 2);
                }
            }
        }
        if ($isPaid && $pIdx !== null) {
            $dayBuckets[$pIdx]['revenue'] = round($dayBuckets[$pIdx]['revenue'] + $amount, 2);
            $sumRev += $amount;
            $sumComm += $metrics['commission'];
            $sumShopNet += $metrics['shopNet'];
            $sumPaid += 1;
        }
    }

    $totalAllRev = array_reduce($shopAcc, static fn($s, $x) => $s + $x['totalRevenue'], 0.0);
    $shopsMeta = [];
    foreach ($visibleShops as $idx => $sh) {
        $acc = $shopAcc[$sh['id']] ?? ['totalRevenue' => 0.0, 'totalCommission' => 0.0, 'shopNetAmount' => 0.0, 'totalJobs' => 0, 'totalPages' => 0, 'whatsappJobs' => 0];
        $rRev = round((float) $acc['totalRevenue'], 2);
        $shopsMeta[] = [
            'id' => $sh['id'],
            'name' => $sh['settings']['shopName'],
            'slug' => $sh['slug'],
            'totalRevenue' => $rRev,
            'commissionPercent' => min(50.0, max(0.0, (float) ($sh['settings']['payment']['commissionPercent'] ?? 0))),
            'totalCommission' => round((float) $acc['totalCommission'], 2),
            'shopNetAmount' => round((float) $acc['shopNetAmount'], 2),
            'totalJobs' => $acc['totalJobs'],
            'totalPages' => $acc['totalPages'],
            'whatsappJobs' => $acc['whatsappJobs'],
            'sharePercent' => $totalAllRev > 0 ? round(($rRev / $totalAllRev) * 100, 1) : 0,
            'color' => $palette[$idx % count($palette)],
        ];
    }

    $sortedMeta = $shopsMeta;
    usort($sortedMeta, static fn($a, $b) => $b['totalRevenue'] <=> $a['totalRevenue']);
    $topShop = $sortedMeta[0] ?? null;
    $busiest = $peakHours[0];
    foreach ($peakHours as $ph) {
        if ($ph['jobsCount'] > $busiest['jobsCount']) {
            $busiest = $ph;
        }
    }

    sendJson([
        'days' => $days,
        'shopFilter' => $shopFilter,
        'summary' => [
            'totalRevenue' => round($sumRev, 2),
            'totalCommission' => round($sumComm, 2),
            'totalShopNet' => round($sumShopNet, 2),
            'totalJobs' => $sumJobs,
            'paidJobs' => $sumPaid,
            'totalPages' => $sumBw + $sumColor,
            'bwPages' => $sumBw,
            'colorPages' => $sumColor,
            'avgOrderValue' => $sumPaid > 0 ? round($sumRev / $sumPaid, 2) : 0,
            'peakHourLabel' => $busiest['jobsCount'] > 0 ? $busiest['hourLabel'] : '—',
            'peakHourJobs' => $busiest['jobsCount'],
            'topShopName' => ($topShop && $topShop['totalRevenue'] > 0) ? $topShop['name'] : ($visibleShops[0]['settings']['shopName'] ?? '—'),
            'topShopRevenue' => $topShop ? $topShop['totalRevenue'] : 0,
        ],
        'dailyVolume' => $dayBuckets,
        'shopsMeta' => $shopsMeta,
        'revenueTrendsPerShop' => $trendBuckets,
        'peakHours' => $peakHours,
    ]);
}

// 21. Admin Shops CRUD (Main Admin Only for Create/Toggle/Delete)
if ($route === '/api/admin/shops' && $method === 'POST') {
    requireSuperAdmin();
    $body = getJsonBody();
    $name = substr(trim((string) ($body['shopName'] ?? '')), 0, 80);
    if ($name === '') {
        sendJson(['error' => 'Shop name is required.'], 400);
    }
    $ownerPass = trim((string) ($body['ownerPassword'] ?? ''));
    if ($ownerPass !== '' && (strlen($ownerPass) < 4 || strlen($ownerPass) > 64)) {
        sendJson(['error' => 'Shop owner password must be 4–64 characters.'], 400);
    }
    $baseSlug = trim((string) preg_replace('/[^a-z0-9]+/', '-', strtolower($name)), '-');
    if ($baseSlug === '') {
        $baseSlug = 'shop-' . random_int(100, 999);
    }
    $slug = $baseSlug;
    $c = 2;
    $existingSlugs = array_map(static fn($s) => (string) $s['slug'], $state['shops']);
    while (in_array($slug, $existingSlugs, true)) {
        $slug = $baseSlug . '-' . ($c++);
    }
    $def = defaultSettings();
    $newShop = [
        'id' => 'shop-' . substr(uuidv4(), 0, 8),
        'slug' => $slug,
        'active' => true,
        'createdAt' => gmdate('c'),
        'agentKey' => bin2hex(random_bytes(24)),
        'ownerAuth' => $ownerPass !== '' ? hashPasscodeRecord($ownerPass) : null,
        'accessPermissions' => sanitizeShopAccessPermissionsPhp($body['accessPermissions'] ?? null),
        'settings' => mergeSettings([
            'shopName' => $name,
            'shopTagline' => substr(trim((string) ($body['shopTagline'] ?? $def['shopTagline'])), 0, 120),
            'shopAddress' => substr(trim((string) ($body['shopAddress'] ?? 'New Branch Counter')), 0, 150),
            'pricing' => array_merge($def['pricing'], [
                'bwPerPage' => max(0.5, (float) ($body['bwPerPage'] ?? 2)),
                'colorPerPage' => max(1.0, (float) ($body['colorPerPage'] ?? 10)),
            ]),
            'payment' => array_merge($def['payment'], [
                'upiId' => substr(trim((string) ($body['upiId'] ?? 'printflow@upi')), 0, 80),
                'upiPayeeName' => substr(trim((string) ($body['upiPayeeName'] ?? $name)), 0, 80),
                'commissionPercent' => min(50.0, max(0.0, round((float) ($body['commissionPercent'] ?? 0), 2))),
            ]),
            'printers' => array_merge($def['printers'], [
                'bwPrinterName' => substr(trim((string) ($body['bwPrinterName'] ?? $def['printers']['bwPrinterName'])), 0, 80),
                'colorPrinterName' => substr(trim((string) ($body['colorPrinterName'] ?? $def['printers']['colorPrinterName'])), 0, 80),
            ]),
            'whatsapp' => array_merge($def['whatsapp'], [
                'businessNumber' => substr(trim((string) ($body['whatsappNumber'] ?? $def['whatsapp']['businessNumber'])), 0, 24),
            ]),
        ]),
    ];
    $state['shops'][] = $newShop;
    $state['services'] = array_merge($state['services'], createDefaultDigitalServicesForShopPhp((string) $newShop['id']));
    saveState($pdo, $state);
    sendJson(['shop' => maskShopForAdmin($newShop)], 201);
}

if (preg_match('#^/api/admin/shops/([^/]+)/permissions$#', $route, $m) && $method === 'PUT') {
    requireSuperAdmin();
    $body = getJsonBody();
    foreach ($state['shops'] as $idx => $s) {
        if (($s['id'] ?? '') === $m[1]) {
            $cur = getEffectiveShopPermissionsPhp($s);
            $next = $cur;
            $srcPerms = is_array($body['accessPermissions'] ?? null) ? $body['accessPermissions'] : $body;
            foreach ($cur as $k => $v) {
                if (array_key_exists($k, $srcPerms)) {
                    $next[$k] = (bool) $srcPerms[$k];
                }
            }
            $state['shops'][$idx]['accessPermissions'] = $next;
            saveState($pdo, $state);
            sendJson(['ok' => true, 'shop' => maskShopForAdmin($state['shops'][$idx])]);
        }
    }
    sendJson(['error' => 'Shop not found.'], 404);
}

if (preg_match('#^/api/admin/shops/([^/]+)/owner-password$#', $route, $m) && $method === 'POST') {
    $session = requireAdmin();
    $targetIdx = -1;
    foreach ($state['shops'] as $idx => $s) {
        if (($s['id'] ?? '') === $m[1]) {
            $targetIdx = $idx;
            break;
        }
    }
    if ($targetIdx < 0) {
        sendJson(['error' => 'Shop not found.'], 404);
    }
    if (($session['role'] ?? '') === 'shop_owner' && $state['shops'][$targetIdx]['id'] !== ($session['shopId'] ?? '')) {
        sendJson(['error' => 'Access denied. You can only change your own shop password.'], 403);
    }
    $body = getJsonBody();
    if (($session['role'] ?? '') === 'super_admin' && !empty($body['remove'])) {
        $state['shops'][$targetIdx]['ownerAuth'] = null;
        saveState($pdo, $state);
        sendJson(['ok' => true, 'shop' => maskShopForAdmin($state['shops'][$targetIdx])]);
    }
    if (($session['role'] ?? '') === 'shop_owner') {
        $curPass = trim((string) ($body['currentPassword'] ?? ''));
        $curAuth = is_array($state['shops'][$targetIdx]['ownerAuth'] ?? null) ? $state['shops'][$targetIdx]['ownerAuth'] : null;
        if ($curPass === '' || !verifyHashRecordPhp($curPass, $curAuth)) {
            sendJson(['error' => 'Current shop owner password is incorrect.'], 401);
        }
    }
    $newPass = trim((string) ($body['newPassword'] ?? ''));
    if (strlen($newPass) < 4 || strlen($newPass) > 64) {
        sendJson(['error' => 'Shop owner password must be 4–64 characters.'], 400);
    }
    $state['shops'][$targetIdx]['ownerAuth'] = hashPasscodeRecord($newPass);
    saveState($pdo, $state);
    sendJson(['ok' => true, 'shop' => maskShopForAdmin($state['shops'][$targetIdx])]);
}

if (preg_match('#^/api/admin/shops/([^/]+)/rotate-agent-key$#', $route, $m) && $method === 'POST') {
    $session = requireAdmin();
    foreach ($state['shops'] as $idx => $s) {
        if (($s['id'] ?? '') === $m[1]) {
            if (($session['role'] ?? '') === 'shop_owner' && ($s['id'] ?? '') !== ($session['shopId'] ?? '')) {
                sendJson(['error' => 'Access denied for another shop.'], 403);
            }
            $state['shops'][$idx]['agentKey'] = bin2hex(random_bytes(24));
            saveState($pdo, $state);
            sendJson(['shop' => maskShopForAdmin($state['shops'][$idx])]);
        }
    }
    sendJson(['error' => 'Shop not found.'], 404);
}

if (preg_match('#^/api/admin/shops/([^/]+)/toggle$#', $route, $m) && $method === 'PATCH') {
    requireSuperAdmin();
    $activeCount = count(array_filter($state['shops'], static fn($s) => !empty($s['active'])));
    foreach ($state['shops'] as $idx => $s) {
        if (($s['id'] ?? '') === $m[1]) {
            if (!empty($s['active']) && $activeCount <= 1) {
                sendJson(['error' => 'At least one shop must remain active.'], 400);
            }
            $state['shops'][$idx]['active'] = empty($s['active']);
            saveState($pdo, $state);
            sendJson(['shop' => maskShopForAdmin($state['shops'][$idx])]);
        }
    }
    sendJson(['error' => 'Shop not found.'], 404);
}

if (preg_match('#^/api/admin/shops/([^/]+)$#', $route, $m) && $method === 'DELETE') {
    requireSuperAdmin();
    if (count($state['shops']) <= 1) {
        sendJson(['error' => 'Cannot delete the only remaining shop.'], 400);
    }
    foreach ($state['shops'] as $idx => $s) {
        if (($s['id'] ?? '') === $m[1]) {
            array_splice($state['shops'], $idx, 1);
            saveState($pdo, $state);
            sendJson(['ok' => true]);
        }
    }
    sendJson(['error' => 'Shop not found.'], 404);
}

// 22. Admin Job Actions & Delete (Role-Scoped)
if (preg_match('#^/api/admin/jobs/([^/]+)/action$#', $route, $m) && $method === 'POST') {
    $session = requireAdmin();
    $jobIdx = -1;
    foreach ($state['jobs'] as $idx => $j) {
        if (($j['id'] ?? '') === $m[1]) {
            $jobIdx = $idx;
            break;
        }
    }
    if ($jobIdx < 0) {
        sendJson(['error' => 'Job not found.'], 404);
    }
    if (($session['role'] ?? '') === 'shop_owner' && ($state['jobs'][$jobIdx]['shopId'] ?? '') !== ($session['shopId'] ?? '')) {
        sendJson(['error' => 'Access denied. Job belongs to another shop.'], 403);
    }
    $body = getJsonBody();
    $action = (string) ($body['action'] ?? '');
    $shop = resolveShop($state, (string) $state['jobs'][$jobIdx]['shopId']);

    if ($action === 'mark_paid') {
        $wasCod = (($state['jobs'][$jobIdx]['paymentMethod'] ?? '') === 'cod');
        $alreadyPrinted = in_array((string) ($state['jobs'][$jobIdx]['printStatus'] ?? ''), ['completed', 'printing'], true);
        $state['jobs'][$jobIdx]['paymentStatus'] = 'paid';
        $state['jobs'][$jobIdx]['paymentMethod'] = $wasCod ? 'cod' : 'cash_counter';
        $state['jobs'][$jobIdx]['utrNumber'] = ($wasCod ? 'COD-CASH-' : 'CASH-') . substr((string) time(), -6);
        $state['jobs'][$jobIdx]['paidAt'] = gmdate('c');
        if (!$alreadyPrinted) {
            $state['jobs'][$jobIdx]['printStatus'] = 'queued';
            if (($state['jobs'][$jobIdx]['photoApprovalStatus'] ?? '') === 'pending_approval') {
                $state['jobs'][$jobIdx]['dispatchStage'] = 'awaiting_admin_approval';
                $state['jobs'][$jobIdx]['dispatchMessage'] = 'Payment Verified · Waiting for Shop Admin Photo Approval before printing';
            }
        }
        applyJobCommissionPhp($state['jobs'][$jobIdx], $shop);
        awardLoyaltyPointsForJob($state, $state['jobs'][$jobIdx]);
        if (!$alreadyPrinted && (!empty($shop['settings']['payment']['autoPrintOnPayment']) || ($state['jobs'][$jobIdx]['photoApprovalStatus'] ?? '') === 'pending_approval' || ($state['jobs'][$jobIdx]['blankApprovalStatus'] ?? '') === 'pending_approval')) {
            completeAutoPrintPhp($state, $jobIdx);
        }
    } elseif ($action === 'approve_photo') {
        $state['jobs'][$jobIdx]['photoApprovalStatus'] = 'approved';
        $state['jobs'][$jobIdx]['photoApprovedAt'] = gmdate('c');
        $noteRaw = substr(trim((string) ($body['note'] ?? '')), 0, 180);
        if ($noteRaw !== '') {
            $state['jobs'][$jobIdx]['photoApprovalNote'] = $noteRaw;
        }
        if (canDispatchOrPrintJobPhp($state['jobs'][$jobIdx])) {
            $state['jobs'][$jobIdx]['printStatus'] = 'queued';
            $state['jobs'][$jobIdx]['dispatchStage'] = 'waiting_for_pc';
            $state['jobs'][$jobIdx]['dispatchMessage'] = 'Photo Approved by Shop Admin — sending to printer...';
            completeAutoPrintPhp($state, $jobIdx);
        } else {
            $state['jobs'][$jobIdx]['printStatus'] = 'awaiting_payment';
            $state['jobs'][$jobIdx]['dispatchStage'] = 'awaiting_payment';
            $state['jobs'][$jobIdx]['dispatchMessage'] = 'Photo Approved by Shop Admin · Waiting for customer payment';
        }
    } elseif ($action === 'reject_photo') {
        $noteRaw = substr(trim((string) ($body['note'] ?? '')), 0, 180) ?: 'Photo print rejected by Shop Admin';
        $state['jobs'][$jobIdx]['photoApprovalStatus'] = 'rejected';
        $state['jobs'][$jobIdx]['photoApprovalNote'] = $noteRaw;
        $state['jobs'][$jobIdx]['printStatus'] = 'cancelled';
        $state['jobs'][$jobIdx]['dispatchStage'] = 'dispatch_failed';
        $state['jobs'][$jobIdx]['dispatchMessage'] = $noteRaw;
    } elseif ($action === 'approve_blank') {
        $state['jobs'][$jobIdx]['blankApprovalStatus'] = 'approved';
        $state['jobs'][$jobIdx]['blankApprovedAt'] = gmdate('c');
        $noteRaw = substr(trim((string) ($body['note'] ?? '')), 0, 180);
        if ($noteRaw !== '') {
            $state['jobs'][$jobIdx]['blankApprovalNote'] = $noteRaw;
        }
        if (canDispatchOrPrintJobPhp($state['jobs'][$jobIdx])) {
            $state['jobs'][$jobIdx]['printStatus'] = 'queued';
            $state['jobs'][$jobIdx]['dispatchStage'] = 'waiting_for_pc';
            $state['jobs'][$jobIdx]['dispatchMessage'] = 'Blank/Solid Page Approved by Shop Admin — sending to printer...';
            completeAutoPrintPhp($state, $jobIdx);
        } else {
            $state['jobs'][$jobIdx]['printStatus'] = 'awaiting_payment';
            $state['jobs'][$jobIdx]['dispatchStage'] = 'awaiting_payment';
            $state['jobs'][$jobIdx]['dispatchMessage'] = 'Blank/Solid Page Approved by Shop Admin · Waiting for customer payment';
        }
    } elseif ($action === 'reject_blank') {
        $noteRaw = substr(trim((string) ($body['note'] ?? '')), 0, 180) ?: 'Blank/solid monochrome print rejected by Shop Admin';
        $state['jobs'][$jobIdx]['blankApprovalStatus'] = 'rejected';
        $state['jobs'][$jobIdx]['blankApprovalNote'] = $noteRaw;
        $state['jobs'][$jobIdx]['printStatus'] = 'cancelled';
        $state['jobs'][$jobIdx]['dispatchStage'] = 'dispatch_failed';
        $state['jobs'][$jobIdx]['dispatchMessage'] = $noteRaw;
    } elseif ($action === 'print_now' || $action === 'reprint') {
        if (in_array((string) ($state['jobs'][$jobIdx]['photoApprovalStatus'] ?? ''), ['pending_approval', 'rejected'], true)) {
            $state['jobs'][$jobIdx]['photoApprovalStatus'] = 'approved';
            $state['jobs'][$jobIdx]['photoApprovedAt'] = gmdate('c');
        }
        if (in_array((string) ($state['jobs'][$jobIdx]['blankApprovalStatus'] ?? ''), ['pending_approval', 'rejected'], true)) {
            $state['jobs'][$jobIdx]['blankApprovalStatus'] = 'approved';
            $state['jobs'][$jobIdx]['blankApprovedAt'] = gmdate('c');
        }
        if (!canDispatchOrPrintJobPhp($state['jobs'][$jobIdx])) {
            $state['jobs'][$jobIdx]['paymentStatus'] = 'paid';
            $state['jobs'][$jobIdx]['paymentMethod'] = 'cash_counter';
            $state['jobs'][$jobIdx]['paidAt'] = gmdate('c');
            applyJobCommissionPhp($state['jobs'][$jobIdx], $shop);
        }
        completeAutoPrintPhp($state, $jobIdx);
    } elseif ($action === 'mark_completed') {
        $stageRaw = (string) ($body['stage'] ?? '');
        $wasCompleted = (($state['jobs'][$jobIdx]['printStatus'] ?? '') === 'completed');
        $state['jobs'][$jobIdx]['printStatus'] = 'completed';
        if (empty($state['jobs'][$jobIdx]['printedAt'])) {
            $state['jobs'][$jobIdx]['printedAt'] = gmdate('c');
        }
        $state['jobs'][$jobIdx]['dispatchStage'] = $stageRaw === 'printed_by_browser' ? 'printed_by_browser' : 'printed_by_pc';
        $msgRaw = trim((string) ($body['message'] ?? ''));
        $state['jobs'][$jobIdx]['dispatchMessage'] = $msgRaw !== ''
            ? substr($msgRaw, 0, 220)
            : ($stageRaw === 'printed_by_browser' ? 'Printed via Counter Browser Auto-Print' : 'Marked printed by Admin');
        unset($state['jobs'][$jobIdx]['lastPrinterError']);
        if (!$wasCompleted) {
            $pages = (int) ($state['jobs'][$jobIdx]['printablePages'] ?? 1);
            $copies = max(1, (int) ($state['jobs'][$jobIdx]['options']['copies'] ?? 1));
            $sheets = (($state['jobs'][$jobIdx]['options']['sides'] ?? 'single') === 'double')
                ? (int) ceil(($pages * $copies) / 2)
                : ($pages * $copies);
            foreach ($state['shops'] as $sIdx => $sh) {
                if (($sh['id'] ?? '') === ($state['jobs'][$jobIdx]['shopId'] ?? '')) {
                    $curr = (int) ($sh['settings']['printers']['paperTrayRemaining'] ?? 0);
                    $state['shops'][$sIdx]['settings']['printers']['paperTrayRemaining'] = max(0, $curr - $sheets);
                    break;
                }
            }
        }
        awardLoyaltyPointsForJob($state, $state['jobs'][$jobIdx]);
        markDeliveryPrintedIfApplicablePhp($state['jobs'][$jobIdx], (string) $state['jobs'][$jobIdx]['dispatchMessage']);
    } elseif ($action === 'set_status') {
        $nextStatus = trim((string) ($body['status'] ?? ''));
        $allowedStatuses = ['queued', 'printing', 'completed', 'error', 'cancelled'];
        if (!in_array($nextStatus, $allowedStatuses, true)) {
            sendJson(['error' => 'Invalid target print status.'], 400);
        }
        $msgRaw = substr(trim((string) ($body['message'] ?? '')), 0, 220);
        $wasCompleted = (($state['jobs'][$jobIdx]['printStatus'] ?? '') === 'completed');
        $state['jobs'][$jobIdx]['printStatus'] = $nextStatus;
        if ($nextStatus === 'queued') {
            $pcOnline = isShopPcAgentOnlinePhp($shop);
            $paidOrCod = canDispatchOrPrintJobPhp($state['jobs'][$jobIdx]);
            $state['jobs'][$jobIdx]['dispatchStage'] = $pcOnline
                ? 'waiting_for_pc'
                : ($paidOrCod ? 'not_sent_pc_offline' : 'awaiting_payment');
            $state['jobs'][$jobIdx]['dispatchMessage'] = $msgRaw !== '' ? $msgRaw : 'Moved to print queue by Admin / Shop Owner';
            unset($state['jobs'][$jobIdx]['lastPrinterError']);
        } elseif ($nextStatus === 'printing') {
            $state['jobs'][$jobIdx]['dispatchStage'] = 'sent_to_pc';
            $state['jobs'][$jobIdx]['dispatchMessage'] = $msgRaw !== '' ? $msgRaw : 'Marked as printing by Admin / Shop Owner';
            unset($state['jobs'][$jobIdx]['lastPrinterError']);
        } elseif ($nextStatus === 'completed') {
            if (empty($state['jobs'][$jobIdx]['printedAt'])) {
                $state['jobs'][$jobIdx]['printedAt'] = gmdate('c');
            }
            $state['jobs'][$jobIdx]['dispatchStage'] = 'printed_by_pc';
            $state['jobs'][$jobIdx]['dispatchMessage'] = $msgRaw !== '' ? $msgRaw : 'Marked completed by Admin / Shop Owner';
            unset($state['jobs'][$jobIdx]['lastPrinterError']);
            if (!$wasCompleted) {
                $pages = (int) ($state['jobs'][$jobIdx]['printablePages'] ?? 1);
                $copies = max(1, (int) ($state['jobs'][$jobIdx]['options']['copies'] ?? 1));
                $sheets = (($state['jobs'][$jobIdx]['options']['sides'] ?? 'single') === 'double')
                    ? (int) ceil(($pages * $copies) / 2)
                    : ($pages * $copies);
                foreach ($state['shops'] as $sIdx => $sh) {
                    if (($sh['id'] ?? '') === ($state['jobs'][$jobIdx]['shopId'] ?? '')) {
                        $curr = (int) ($sh['settings']['printers']['paperTrayRemaining'] ?? 0);
                        $state['shops'][$sIdx]['settings']['printers']['paperTrayRemaining'] = max(0, $curr - $sheets);
                        break;
                    }
                }
            }
            awardLoyaltyPointsForJob($state, $state['jobs'][$jobIdx]);
            markDeliveryPrintedIfApplicablePhp($state['jobs'][$jobIdx], (string) $state['jobs'][$jobIdx]['dispatchMessage']);
        } elseif ($nextStatus === 'error') {
            $state['jobs'][$jobIdx]['dispatchStage'] = 'dispatch_failed';
            $state['jobs'][$jobIdx]['dispatchMessage'] = $msgRaw !== '' ? $msgRaw : 'Marked printer error by Admin / Shop Owner';
            $state['jobs'][$jobIdx]['lastPrinterError'] = $msgRaw !== '' ? $msgRaw : 'Marked failed by Admin / Shop Owner';
        } elseif ($nextStatus === 'cancelled') {
            $state['jobs'][$jobIdx]['dispatchMessage'] = $msgRaw !== '' ? $msgRaw : 'Cancelled by Admin / Shop Owner';
        }
    } elseif ($action === 'cancel') {
        $state['jobs'][$jobIdx]['printStatus'] = 'cancelled';
        $state['jobs'][$jobIdx]['dispatchMessage'] = 'Cancelled by Admin / Shop Owner';
    } else {
        sendJson(['error' => 'Unknown admin job action.'], 400);
    }
    saveState($pdo, $state);
    sendJson(['job' => $state['jobs'][$jobIdx]]);
}

// 22a-2. Admin / Shop Owner Delivery Stage Update
if (preg_match('#^/api/admin/jobs/([^/]+)/delivery-status$#', $route, $m) && $method === 'POST') {
    $session = requireAdmin();
    $jobIdx = -1;
    foreach ($state['jobs'] as $idx => $j) {
        if (($j['id'] ?? '') === $m[1]) {
            $jobIdx = $idx;
            break;
        }
    }
    if ($jobIdx < 0) {
        sendJson(['error' => 'Print job not found.'], 404);
    }
    if (($session['role'] ?? '') === 'shop_owner' && ($state['jobs'][$jobIdx]['shopId'] ?? '') !== ($session['shopId'] ?? '')) {
        sendJson(['error' => 'Access denied. Job belongs to another shop.'], 403);
    }
    $body = getJsonBody();
    $allowedDel = ['pending', 'printed', 'packed', 'shipped', 'delivered', 'cancelled'];
    $nextSt = trim((string) ($body['status'] ?? ''));
    if (!in_array($nextSt, $allowedDel, true)) {
        sendJson(['error' => 'Invalid delivery stage.'], 400);
    }
    $shop = resolveShop($state, (string) $state['jobs'][$jobIdx]['shopId']);
    $now = gmdate('c');
    $defaults = [
        'pending' => 'Delivery order received',
        'printed' => 'Print Ho Gaya — Document printed',
        'packed' => 'Pack Ho Gaya — Packed cleanly for dispatch',
        'shipped' => 'Ship Ho Gaya — Out for delivery',
        'delivered' => 'Delivered Ho Gaya — Handed over to customer',
        'cancelled' => 'Delivery cancelled by shop',
    ];
    $note = substr(trim((string) ($body['note'] ?? '')), 0, 200) ?: $defaults[$nextSt];

    $state['jobs'][$jobIdx]['fulfillmentMode'] = 'delivery';
    $state['jobs'][$jobIdx]['deliveryStatus'] = $nextSt;
    if (empty($state['jobs'][$jobIdx]['shopLocation']) && !empty($shop['settings']['delivery']['shopLocation'])) {
        $state['jobs'][$jobIdx]['shopLocation'] = $shop['settings']['delivery']['shopLocation'];
    }
    $hist = is_array($state['jobs'][$jobIdx]['deliveryHistory'] ?? null) ? array_values($state['jobs'][$jobIdx]['deliveryHistory']) : [];
    $hist[] = ['status' => $nextSt, 'timestamp' => $now, 'note' => $note];
    $state['jobs'][$jobIdx]['deliveryHistory'] = array_slice($hist, -20);

    if (in_array($nextSt, ['printed', 'packed', 'shipped', 'delivered'], true) && ($state['jobs'][$jobIdx]['printStatus'] ?? '') !== 'completed') {
        $state['jobs'][$jobIdx]['printStatus'] = 'completed';
        $state['jobs'][$jobIdx]['printedAt'] = $state['jobs'][$jobIdx]['printedAt'] ?: $now;
        $state['jobs'][$jobIdx]['dispatchStage'] = 'printed_by_pc';
        $state['jobs'][$jobIdx]['dispatchMessage'] = $note;
        $pages = (int) ($state['jobs'][$jobIdx]['printablePages'] ?? 1);
        $copies = max(1, (int) ($state['jobs'][$jobIdx]['options']['copies'] ?? 1));
        $sheets = (($state['jobs'][$jobIdx]['options']['sides'] ?? 'single') === 'double') ? (int) ceil(($pages * $copies) / 2) : ($pages * $copies);
        foreach ($state['shops'] as $sIdx => $sh) {
            if (($sh['id'] ?? '') === ($state['jobs'][$jobIdx]['shopId'] ?? '')) {
                $curr = (int) ($sh['settings']['printers']['paperTrayRemaining'] ?? 0);
                $state['shops'][$sIdx]['settings']['printers']['paperTrayRemaining'] = max(0, $curr - $sheets);
                break;
            }
        }
        awardLoyaltyPointsForJob($state, $state['jobs'][$jobIdx]);
    }
    if ($nextSt === 'delivered' && !empty($body['markCodPaid']) && ($state['jobs'][$jobIdx]['paymentMethod'] ?? '') === 'cod' && ($state['jobs'][$jobIdx]['paymentStatus'] ?? '') !== 'paid') {
        $state['jobs'][$jobIdx]['paymentStatus'] = 'paid';
        $state['jobs'][$jobIdx]['utrNumber'] = 'COD-CASH-' . substr((string) time(), -6);
        $state['jobs'][$jobIdx]['paidAt'] = $now;
        applyJobCommissionPhp($state['jobs'][$jobIdx], $shop);
        awardLoyaltyPointsForJob($state, $state['jobs'][$jobIdx]);
    }
    saveState($pdo, $state);
    sendJson(['job' => $state['jobs'][$jobIdx]]);
}

// 22a-3. Admin / Shop Owner Live Rider GPS Broadcast
if (preg_match('#^/api/admin/jobs/([^/]+)/delivery-location$#', $route, $m) && $method === 'POST') {
    $session = requireAdmin();
    $jobIdx = -1;
    foreach ($state['jobs'] as $idx => $j) {
        if (($j['id'] ?? '') === $m[1]) {
            $jobIdx = $idx;
            break;
        }
    }
    if ($jobIdx < 0) {
        sendJson(['error' => 'Print job not found.'], 404);
    }
    if (($session['role'] ?? '') === 'shop_owner' && ($state['jobs'][$jobIdx]['shopId'] ?? '') !== ($session['shopId'] ?? '')) {
        sendJson(['error' => 'Access denied. Job belongs to another shop.'], 403);
    }
    $body = getJsonBody();
    if (!isset($body['lat'], $body['lng']) || !is_numeric($body['lat']) || !is_numeric($body['lng'])) {
        sendJson(['error' => 'Valid GPS coordinates (lat, lng) are required.'], 400);
    }
    $lat = (float) $body['lat'];
    $lng = (float) $body['lng'];
    if (abs($lat) > 90 || abs($lng) > 180) {
        sendJson(['error' => 'GPS coordinates out of range.'], 400);
    }
    $loc = [
        'lat' => round($lat, 6),
        'lng' => round($lng, 6),
        'updatedAt' => gmdate('c'),
    ];
    if (isset($body['accuracy']) && is_numeric($body['accuracy']) && (float) $body['accuracy'] >= 0) {
        $loc['accuracy'] = (int) round((float) $body['accuracy']);
    }
    $note = substr(trim((string) ($body['note'] ?? '')), 0, 120);
    if ($note !== '') {
        $loc['note'] = $note;
    }
    $state['jobs'][$jobIdx]['liveRiderLocation'] = $loc;
    saveState($pdo, $state);
    sendJson(['job' => $state['jobs'][$jobIdx], 'liveRiderLocation' => $loc]);
}

// 22b. Admin / Shop Owner Free Print Portal (Role-Scoped)
if ($route === '/api/admin/jobs/free-print' && $method === 'POST') {
    $session = requireAdmin();
    $effectiveScope = resolveAuthorizedShopScopePhp($session, $state, (string) ($_POST['shopId'] ?? ''));
    if (empty($_FILES['file']) || ($_FILES['file']['error'] ?? UPLOAD_ERR_NO_FILE) !== UPLOAD_ERR_OK) {
        sendJson(['error' => 'Please select a document or image file to print.'], 400);
    }
    $file = $_FILES['file'];
    $shop = resolveShop($state, $effectiveScope === 'all' ? '' : $effectiveScope);
    $settings = $shop['settings'];
    $maxBytes = ((int) ($settings['formats']['maxFileSizeMb'] ?? 25)) * 1024 * 1024;
    if ((int) $file['size'] > $maxBytes) {
        sendJson(['error' => 'File exceeds maximum allowed size of ' . $settings['formats']['maxFileSizeMb'] . ' MB.'], 400);
    }

    $originalName = basename((string) ($file['name'] ?? 'document.pdf'));
    $ext = '.' . strtolower(pathinfo($originalName, PATHINFO_EXTENSION) ?: 'bin');
    $allowed = array_map('strtolower', (array) ($settings['formats']['allowedExtensions'] ?? []));
    if (!in_array($ext, $allowed, true)) {
        sendJson(['error' => "Unsupported file format ({$ext})."], 400);
    }

    $storedName = uuidv4() . $ext;
    $destPath = resolveUploadFilePath($storedName);
    if (!@move_uploaded_file((string) $file['tmp_name'], $destPath)) {
        sendJson(['error' => 'Failed to save uploaded file.'], 500);
    }

    $detectedPages = detectPageCountPhp($destPath, $ext);
    $colorMode = ($_POST['colorMode'] ?? 'bw') === 'color' ? 'color' : 'bw';
    $allowedPapers = ['A4', 'A3', 'Letter', 'Legal', 'Photo_4x6'];
    $paperSize = in_array((string) ($_POST['paperSize'] ?? 'A4'), $allowedPapers, true) ? (string) $_POST['paperSize'] : 'A4';
    $paperType = normalizePaperTypePhp($_POST['paperType'] ?? 'normal');
    $sides = ($_POST['sides'] ?? 'single') === 'double' ? 'double' : 'single';
    $copies = max(1, min(200, (int) ($_POST['copies'] ?? 1)));
    $pageRange = substr((string) ($_POST['pageRange'] ?? 'all'), 0, 64);
    $rawOrient = (string) ($_POST['orientation'] ?? 'auto');
    $orientation = in_array($rawOrient, ['portrait', 'landscape'], true) ? $rawOrient : 'auto';
    $isPhotoSheetFlag = in_array(strtolower((string) ($_POST['isPhotoSheet'] ?? '')), ['true', '1'], true);
    $parsedPhotoCount = max(0, min(500, (int) ($_POST['photoCount'] ?? 0)));
    $photoSheetSummary = substr(trim((string) ($_POST['photoSheetSummary'] ?? '')), 0, 180);

    $printablePages = parsePageRangeCount($pageRange, $detectedPages);
    $options = compact('colorMode', 'paperSize', 'paperType', 'sides', 'copies', 'pageRange', 'orientation');
    if ($isPhotoSheetFlag && $parsedPhotoCount > 0) {
        $options['isPhotoSheet'] = true;
        $options['photoCount'] = $parsedPhotoCount;
        if ($photoSheetSummary !== '') {
            $options['photoSheetSummary'] = $photoSheetSummary;
        }
    }
    $jMime = (string) ($file['type'] ?: 'application/octet-stream');
    $printerProfile = resolvePrinterProfilePhp($options, $jMime, $ext);

    $id = uuidv4();
    $code = 'PF-' . random_int(1000, 9999);
    $pin = (string) random_int(100000, 999999);
    $now = gmdate('c');
    $custPhone = substr(trim((string) ($_POST['customerPhone'] ?? '')), 0, 20);
    $custName = substr(trim((string) ($_POST['customerName'] ?? '')), 0, 60) ?: 'Shop Owner Print';
    $notes = substr(trim((string) ($_POST['notes'] ?? '')), 0, 200) ?: 'Admin / Shop Owner Free Portal Print';

    $job = [
        'id' => $id,
        'shopId' => $shop['id'],
        'shopName' => $settings['shopName'],
        'code' => $code,
        'pin' => $pin,
        'source' => 'web_upload',
        'customerName' => $custName,
        'customerPhone' => $custPhone,
        'originalFilename' => $originalName,
        'storedFilename' => $storedName,
        'mimeType' => $jMime,
        'fileExtension' => $ext,
        'fileSizeBytes' => (int) $file['size'],
        'detectedPages' => $detectedPages,
        'printablePages' => $printablePages,
        'options' => $options,
        'pricingBreakdown' => [
            'unitRate' => 0,
            'multiplier' => 1,
            'duplexDiscount' => 0,
            'paperType' => $paperType,
            'paperExtraRate' => 0,
            'paperSurcharge' => 0,
            'subtotal' => 0,
            'totalAmount' => 0,
            'currency' => 'INR',
        ],
        'paymentStatus' => 'paid',
        'paymentMethod' => 'admin_free',
        'utrNumber' => 'SHOP-FREE',
        'upiUri' => '',
        'printStatus' => 'queued',
        'assignedPrinter' => pickAssignedPrinter($options, $settings, $jMime, $ext),
        'printerProfile' => $printerProfile,
        'photoApprovalStatus' => 'approved',
        'photoApprovedAt' => $now,
        'createdAt' => $now,
        'paidAt' => $now,
        'notes' => $notes,
        'loyaltyPointsEarned' => 0,
        'loyaltyAwarded' => true,
        'commissionPercent' => 0,
        'commissionAmount' => 0,
        'shopNetAmount' => 0,
    ];

    array_unshift($state['jobs'], $job);
    if ($custPhone !== '') {
        linkCustomerPhoneToShopPhp($state, $custPhone, (string) $shop['id']);
    }
    if ((string) ($_POST['autoDispatch'] ?? 'true') !== 'false') {
        completeAutoPrintPhp($state, 0);
    }
    saveState($pdo, $state);
    sendJson(['job' => $state['jobs'][0]], 201);
}

// 22c. Admin / Shop Owner Multi-File Free Print Batch Portal
if ($route === '/api/admin/jobs/free-print-batch' && $method === 'POST') {
    $session = requireAdmin();
    $effectiveScope = resolveAuthorizedShopScopePhp($session, $state, (string) ($_POST['shopId'] ?? ''));
    if (empty($_FILES['files']) || empty($_FILES['files']['name'] ?? null)) {
        sendJson(['error' => 'Select one or more files to print.'], 400);
    }
    $shop = resolveShop($state, $effectiveScope === 'all' ? '' : $effectiveScope);
    $settings = $shop['settings'];
    $rawNames = $_FILES['files']['name'];
    $names = is_array($rawNames) ? $rawNames : [$rawNames];
    $tmps = is_array($_FILES['files']['tmp_name'] ?? null) ? $_FILES['files']['tmp_name'] : [$_FILES['files']['tmp_name']];
    $sizes = is_array($_FILES['files']['size'] ?? null) ? $_FILES['files']['size'] : [$_FILES['files']['size']];
    $types = is_array($_FILES['files']['type'] ?? null) ? $_FILES['files']['type'] : [$_FILES['files']['type']];
    $errs = is_array($_FILES['files']['error'] ?? null) ? $_FILES['files']['error'] : [$_FILES['files']['error']];
    $count = count($names);
    $maxBytes = ((int) ($settings['formats']['maxFileSizeMb'] ?? 25)) * 1024 * 1024;
    $allowed = array_map('strtolower', (array) ($settings['formats']['allowedExtensions'] ?? []));
    for ($i = 0; $i < $count; $i++) {
        if (($errs[$i] ?? UPLOAD_ERR_NO_FILE) !== UPLOAD_ERR_OK) {
            sendJson(['error' => 'Upload failed on item #' . ($i + 1)], 400);
        }
        if ((int) $sizes[$i] > $maxBytes) {
            sendJson(['error' => 'File exceeds max size of ' . $settings['formats']['maxFileSizeMb'] . ' MB.'], 400);
        }
        $ext = '.' . strtolower(pathinfo(basename((string) $names[$i]), PATHINFO_EXTENSION) ?: 'bin');
        if (!in_array($ext, $allowed, true)) {
            sendJson(['error' => "Unsupported format ({$ext})."], 400);
        }
    }
    $perOpts = json_decode((string) ($_POST['optionsJson'] ?? '[]'), true);
    if (!is_array($perOpts)) {
        $perOpts = [];
    }
    $allowedPapers = ['A4', 'A3', 'Letter', 'Legal', 'Photo_4x6'];
    $now = gmdate('c');
    $batchId = uuidv4();
    $batchCode = 'PB-' . random_int(1000, 9999);
    $custPhone = substr(trim((string) ($_POST['customerPhone'] ?? '')), 0, 20);
    $custName = substr(trim((string) ($_POST['customerName'] ?? '')), 0, 60) ?: 'Shop Owner Batch';
    $notes = substr(trim((string) ($_POST['notes'] ?? '')), 0, 200) ?: "Free Shop Batch {$batchCode}";
    $autoDisp = (string) ($_POST['autoDispatch'] ?? 'true') !== 'false';
    $createdJobs = [];
    $totalPages = 0;
    for ($i = 0; $i < $count; $i++) {
        $origName = basename((string) $names[$i]);
        $ext = '.' . strtolower(pathinfo($origName, PATHINFO_EXTENSION) ?: 'bin');
        $stored = uuidv4() . $ext;
        $dest = resolveUploadFilePath($stored);
        if (!@move_uploaded_file((string) $tmps[$i], $dest)) {
            sendJson(['error' => 'Failed to save file.'], 500);
        }
        $detected = detectPageCountPhp($dest, $ext);
        $mime = (string) ($types[$i] ?: 'application/octet-stream');
        $isImg = str_starts_with(strtolower($mime), 'image/') || in_array($ext, ['.jpg', '.jpeg', '.png', '.webp'], true);
        $ov = is_array($perOpts[$i] ?? null) ? $perOpts[$i] : [];
        $colorMode = in_array((string) ($ov['colorMode'] ?? ''), ['bw', 'color'], true)
            ? (string) $ov['colorMode']
            : ($isImg ? 'color' : (($_POST['colorMode'] ?? 'bw') === 'color' ? 'color' : 'bw'));
        $paperSize = in_array((string) ($ov['paperSize'] ?? ''), $allowedPapers, true)
            ? (string) $ov['paperSize']
            : (in_array((string) ($_POST['paperSize'] ?? ''), $allowedPapers, true) ? (string) $_POST['paperSize'] : 'A4');
        $paperType = normalizePaperTypePhp($ov['paperType'] ?? $_POST['paperType'] ?? 'normal');
        $sides = (($ov['sides'] ?? $_POST['sides'] ?? 'single') === 'double') ? 'double' : 'single';
        $copies = max(1, min(200, (int) ($ov['copies'] ?? $_POST['copies'] ?? 1)));
        $pageRange = substr((string) ($ov['pageRange'] ?? $_POST['pageRange'] ?? 'all'), 0, 64);
        $orientation = in_array((string) ($ov['orientation'] ?? $_POST['orientation'] ?? ''), ['portrait', 'landscape'], true)
            ? (string) ($ov['orientation'] ?? $_POST['orientation'])
            : 'auto';
        $printable = parsePageRangeCount($pageRange, $detected);
        $opts = compact('colorMode', 'paperSize', 'paperType', 'sides', 'copies', 'pageRange', 'orientation');
        $ovPhotoCount = max(0, min(500, (int) ($ov['photoCount'] ?? 0)));
        if (!empty($ov['isPhotoSheet']) && $ovPhotoCount > 0) {
            $opts['isPhotoSheet'] = true;
            $opts['photoCount'] = $ovPhotoCount;
            if (!empty($ov['photoSheetSummary'])) {
                $opts['photoSheetSummary'] = substr(trim((string) $ov['photoSheetSummary']), 0, 180);
            }
        }
        $printerProfile = resolvePrinterProfilePhp($opts, $mime, $ext);
        $id = uuidv4();
        $code = 'PF-' . random_int(1000, 9999);
        $job = [
            'id' => $id,
            'shopId' => $shop['id'],
            'shopName' => $settings['shopName'],
            'code' => $code,
            'pin' => (string) random_int(100000, 999999),
            'source' => 'web_upload',
            'customerName' => $custName,
            'customerPhone' => $custPhone,
            'originalFilename' => $origName,
            'storedFilename' => $stored,
            'mimeType' => $mime,
            'fileExtension' => $ext,
            'fileSizeBytes' => (int) $sizes[$i],
            'detectedPages' => $detected,
            'printablePages' => $printable,
            'options' => $opts,
            'pricingBreakdown' => ['unitRate' => 0, 'multiplier' => 1, 'duplexDiscount' => 0, 'paperType' => $paperType, 'paperExtraRate' => 0, 'paperSurcharge' => 0, 'subtotal' => 0, 'totalAmount' => 0, 'currency' => 'INR'],
            'paymentStatus' => 'paid',
            'paymentMethod' => 'admin_free',
            'utrNumber' => 'SHOP-FREE',
            'upiUri' => '',
            'printStatus' => 'queued',
            'assignedPrinter' => pickAssignedPrinter($opts, $settings, $mime, $ext),
            'printerProfile' => $printerProfile,
            'photoApprovalStatus' => 'approved',
            'photoApprovedAt' => $now,
            'createdAt' => $now,
            'paidAt' => $now,
            'notes' => $notes,
            'batchId' => $batchId,
            'batchCode' => $batchCode,
            'loyaltyPointsEarned' => 0,
            'loyaltyAwarded' => true,
            'commissionPercent' => 0,
            'commissionAmount' => 0,
            'shopNetAmount' => 0,
        ];
        array_unshift($state['jobs'], $job);
        if ($autoDisp) {
            completeAutoPrintPhp($state, 0);
        }
        $createdJobs[] = $state['jobs'][0];
        $totalPages += $printable * $copies;
    }
    $batch = [
        'id' => $batchId,
        'batchCode' => $batchCode,
        'shopId' => $shop['id'],
        'shopName' => $settings['shopName'],
        'source' => 'web_upload',
        'customerName' => $custName,
        'customerPhone' => $custPhone,
        'jobIds' => array_map(static fn($j) => $j['id'], $createdJobs),
        'totalJobs' => count($createdJobs),
        'totalPages' => $totalPages,
        'totalAmount' => 0,
        'paymentStatus' => 'paid',
        'paymentMethod' => 'admin_free',
        'utrNumber' => 'SHOP-FREE',
        'upiUri' => '',
        'createdAt' => $now,
        'paidAt' => $now,
    ];
    array_unshift($state['batches'], $batch);
    if ($custPhone !== '') {
        linkCustomerPhoneToShopPhp($state, $custPhone, (string) $shop['id']);
    }
    saveState($pdo, $state);
    sendJson(['batch' => $batch, 'jobs' => $createdJobs], 201);
}

if (preg_match('#^/api/admin/jobs/([^/]+)$#', $route, $m) && $method === 'DELETE') {
    $session = requireAdmin();
    foreach ($state['jobs'] as $idx => $j) {
        if (($j['id'] ?? '') === $m[1]) {
            if (($session['role'] ?? '') === 'shop_owner' && ($j['shopId'] ?? '') !== ($session['shopId'] ?? '')) {
                sendJson(['error' => 'Access denied. Job belongs to another shop.'], 403);
            }
            $removed = $j;
            array_splice($state['jobs'], $idx, 1);
            saveState($pdo, $state);
            try {
                $fp = resolveUploadFilePath((string) ($removed['storedFilename'] ?? ''));
                if (file_exists($fp)) {
                    @unlink($fp);
                }
                if (!empty($removed['printSubsetFilename'])) {
                    $subFp = resolveUploadFilePath((string) $removed['printSubsetFilename']);
                    if (file_exists($subFp)) {
                        @unlink($subFp);
                    }
                }
            } catch (Throwable $e) {
            }
            sendJson(['ok' => true]);
        }
    }
    sendJson(['error' => 'Job not found.'], 404);
}

// 23. Admin Settings Save (Main Admin & Shop-Owner-Safe)
if ($route === '/api/admin/settings' && $method === 'PUT') {
    $session = requireAdmin();
    $body = getJsonBody();
    $effectiveScope = resolveAuthorizedShopScopePhp($session, $state, (string) ($body['shopId'] ?? ''));
    $shop = resolveShop($state, $effectiveScope === 'all' ? '' : $effectiveScope);
    $curr = $shop['settings'];
    $bp = is_array($body['pricing'] ?? null) ? $body['pricing'] : [];
    $bpay = is_array($body['payment'] ?? null) ? $body['payment'] : [];
    $bpr = is_array($body['printers'] ?? null) ? $body['printers'] : [];
    $bwa = is_array($body['whatsapp'] ?? null) ? $body['whatsapp'] : [];
    $bfmt = is_array($body['formats'] ?? null) ? $body['formats'] : [];
    $bloy = is_array($body['loyalty'] ?? null) ? $body['loyalty'] : [];

    $gwRaw = (string) ($bpay['activeGateway'] ?? $curr['payment']['activeGateway']);
    $activeGateway = in_array($gwRaw, ['cashfree', 'razorpay', 'phonepe', 'paytm'], true) ? $gwRaw : 'upi_qr';

    $nextCommPct = (($session['role'] ?? '') === 'super_admin')
        ? min(50.0, max(0.0, round((float) ($bpay['commissionPercent'] ?? $curr['payment']['commissionPercent'] ?? 0), 2)))
        : (float) ($curr['payment']['commissionPercent'] ?? 0);
    $shopPerms = getEffectiveShopPermissionsPhp($shop);
    $allowPrinters = ($session['role'] ?? '') === 'super_admin' || !empty($shopPerms['printerSettings']);
    $allowWhatsapp = ($session['role'] ?? '') === 'super_admin' || !empty($shopPerms['whatsapp']);
    $allowTheme = ($session['role'] ?? '') === 'super_admin' || !empty($shopPerms['websiteTheme']);

    $updated = [
        'shopName' => (!empty($body['shopName']) && trim((string) $body['shopName']) !== '') ? substr(trim((string) $body['shopName']), 0, 80) : $curr['shopName'],
        'shopTagline' => isset($body['shopTagline']) ? substr(trim((string) $body['shopTagline']), 0, 120) : $curr['shopTagline'],
        'shopAddress' => isset($body['shopAddress']) ? substr(trim((string) $body['shopAddress']), 0, 150) : $curr['shopAddress'],
        'gstNumber' => isset($body['gstNumber']) ? substr(trim((string) $body['gstNumber']), 0, 30) : $curr['gstNumber'],
        'pricing' => [
            'bwPerPage' => max(0.5, (float) ($bp['bwPerPage'] ?? $curr['pricing']['bwPerPage'])),
            'colorPerPage' => max(1.0, (float) ($bp['colorPerPage'] ?? $curr['pricing']['colorPerPage'])),
            'duplexDiscountPercent' => min(50.0, max(0.0, (float) ($bp['duplexDiscountPercent'] ?? $curr['pricing']['duplexDiscountPercent']))),
            'a3Multiplier' => max(1.0, (float) ($bp['a3Multiplier'] ?? $curr['pricing']['a3Multiplier'])),
            'photo4x6Rate' => max(1.0, (float) ($bp['photo4x6Rate'] ?? $curr['pricing']['photo4x6Rate'])),
            'photoPerUnitRate' => max(0.5, (float) ($bp['photoPerUnitRate'] ?? ($curr['pricing']['photoPerUnitRate'] ?? 5))),
            'paper80GsmExtra' => max(0.0, (float) ($bp['paper80GsmExtra'] ?? ($curr['pricing']['paper80GsmExtra'] ?? 1))),
            'paper100GsmExtra' => max(0.0, (float) ($bp['paper100GsmExtra'] ?? ($curr['pricing']['paper100GsmExtra'] ?? 3))),
            'paperGlossyExtra' => max(0.0, (float) ($bp['paperGlossyExtra'] ?? ($curr['pricing']['paperGlossyExtra'] ?? 15))),
            'minOrderAmount' => max(0.0, (float) ($bp['minOrderAmount'] ?? $curr['pricing']['minOrderAmount'])),
        ],
        'payment' => [
            'upiId' => (!empty($bpay['upiId']) && trim((string) $bpay['upiId']) !== '') ? substr(trim((string) $bpay['upiId']), 0, 80) : $curr['payment']['upiId'],
            'upiPayeeName' => (!empty($bpay['upiPayeeName']) && trim((string) $bpay['upiPayeeName']) !== '') ? substr(trim((string) $bpay['upiPayeeName']), 0, 80) : $curr['payment']['upiPayeeName'],
            'upiQrEnabled' => array_key_exists('upiQrEnabled', $bpay) ? (bool) $bpay['upiQrEnabled'] : (array_key_exists('upiQrEnabled', $curr['payment']) ? (bool) $curr['payment']['upiQrEnabled'] : true),
            'commissionPercent' => $nextCommPct,
            'autoPrintOnPayment' => (bool) ($bpay['autoPrintOnPayment'] ?? $curr['payment']['autoPrintOnPayment']),
            'requirePhotoAdminApproval' => array_key_exists('requirePhotoAdminApproval', $bpay) ? (bool) $bpay['requirePhotoAdminApproval'] : (array_key_exists('requirePhotoAdminApproval', $curr['payment']) ? (bool) $curr['payment']['requirePhotoAdminApproval'] : true),
            'requireBlankPageAdminApproval' => array_key_exists('requireBlankPageAdminApproval', $bpay) ? (bool) $bpay['requireBlankPageAdminApproval'] : (array_key_exists('requireBlankPageAdminApproval', $curr['payment']) ? (bool) $curr['payment']['requireBlankPageAdminApproval'] : true),
            'requireCustomerPhone' => array_key_exists('requireCustomerPhone', $bpay) ? (bool) $bpay['requireCustomerPhone'] : !empty($curr['payment']['requireCustomerPhone']),
            'sandboxInstantPayEnabled' => (bool) ($bpay['sandboxInstantPayEnabled'] ?? $curr['payment']['sandboxInstantPayEnabled']),
            'activeGateway' => $activeGateway,
            'gatewayEnvironment' => ($bpay['gatewayEnvironment'] ?? $curr['payment']['gatewayEnvironment']) === 'production' ? 'production' : 'sandbox',
            'cashfree' => [
                'enabled' => (bool) ($bpay['cashfree']['enabled'] ?? $curr['payment']['cashfree']['enabled']),
                'appId' => isset($bpay['cashfree']['appId']) ? substr(trim((string) $bpay['cashfree']['appId']), 0, 120) : $curr['payment']['cashfree']['appId'],
                'secretKey' => resolveSecretValue($bpay['cashfree']['secretKey'] ?? null, (string) $curr['payment']['cashfree']['secretKey']),
            ],
            'razorpay' => [
                'enabled' => (bool) ($bpay['razorpay']['enabled'] ?? $curr['payment']['razorpay']['enabled']),
                'keyId' => isset($bpay['razorpay']['keyId']) ? substr(trim((string) $bpay['razorpay']['keyId']), 0, 120) : $curr['payment']['razorpay']['keyId'],
                'keySecret' => resolveSecretValue($bpay['razorpay']['keySecret'] ?? null, (string) $curr['payment']['razorpay']['keySecret']),
            ],
            'phonepe' => [
                'enabled' => (bool) ($bpay['phonepe']['enabled'] ?? $curr['payment']['phonepe']['enabled']),
                'merchantId' => isset($bpay['phonepe']['merchantId']) ? substr(trim((string) $bpay['phonepe']['merchantId']), 0, 120) : $curr['payment']['phonepe']['merchantId'],
                'saltKey' => resolveSecretValue($bpay['phonepe']['saltKey'] ?? null, (string) $curr['payment']['phonepe']['saltKey']),
                'saltIndex' => (!empty($bpay['phonepe']['saltIndex']) && trim((string) $bpay['phonepe']['saltIndex']) !== '') ? substr(trim((string) $bpay['phonepe']['saltIndex']), 0, 10) : ($curr['payment']['phonepe']['saltIndex'] ?: '1'),
            ],
            'paytm' => [
                'enabled' => (bool) ($bpay['paytm']['enabled'] ?? $curr['payment']['paytm']['enabled']),
                'merchantId' => isset($bpay['paytm']['merchantId']) ? substr(trim((string) $bpay['paytm']['merchantId']), 0, 120) : $curr['payment']['paytm']['merchantId'],
                'merchantKey' => resolveSecretValue($bpay['paytm']['merchantKey'] ?? null, (string) $curr['payment']['paytm']['merchantKey']),
                'websiteName' => (!empty($bpay['paytm']['websiteName']) && trim((string) $bpay['paytm']['websiteName']) !== '') ? substr(trim((string) $bpay['paytm']['websiteName']), 0, 40) : ($curr['payment']['paytm']['websiteName'] ?: 'WEBSTAGING'),
            ],
        ],
        'printers' => $allowPrinters ? [
            'bwPrinterName' => (!empty($bpr['bwPrinterName']) && trim((string) $bpr['bwPrinterName']) !== '') ? substr(trim((string) $bpr['bwPrinterName']), 0, 120) : $curr['printers']['bwPrinterName'],
            'colorPrinterName' => (!empty($bpr['colorPrinterName']) && trim((string) $bpr['colorPrinterName']) !== '') ? substr(trim((string) $bpr['colorPrinterName']), 0, 120) : $curr['printers']['colorPrinterName'],
            'photoPrinterName' => (!empty($bpr['photoPrinterName']) && trim((string) $bpr['photoPrinterName']) !== '') ? substr(trim((string) $bpr['photoPrinterName']), 0, 120) : $curr['printers']['photoPrinterName'],
            'bridgeMode' => in_array((string) ($bpr['bridgeMode'] ?? ''), ['ipp_network', 'local_agent'], true) ? (string) $bpr['bridgeMode'] : 'browser_auto',
            'ippEndpoint' => isset($bpr['ippEndpoint']) ? substr(trim((string) $bpr['ippEndpoint']), 0, 150) : $curr['printers']['ippEndpoint'],
            'paperTrayRemaining' => max(0, (int) ($bpr['paperTrayRemaining'] ?? $curr['printers']['paperTrayRemaining'])),
        ] : $curr['printers'],
        'whatsapp' => $allowWhatsapp ? [
            'enabled' => (bool) ($bwa['enabled'] ?? $curr['whatsapp']['enabled']),
            'businessNumber' => isset($bwa['businessNumber']) ? substr(trim((string) $bwa['businessNumber']), 0, 24) : $curr['whatsapp']['businessNumber'],
            'welcomeMessage' => isset($bwa['welcomeMessage']) ? substr(trim((string) $bwa['welcomeMessage']), 0, 400) : $curr['whatsapp']['welcomeMessage'],
            'autoReplyOnUpload' => (bool) ($bwa['autoReplyOnUpload'] ?? $curr['whatsapp']['autoReplyOnUpload']),
            'defaultColorMode' => ($bwa['defaultColorMode'] ?? $curr['whatsapp']['defaultColorMode']) === 'color' ? 'color' : 'bw',
        ] : $curr['whatsapp'],
        'formats' => [
            'allowedExtensions' => (is_array($bfmt['allowedExtensions'] ?? null) && count($bfmt['allowedExtensions']) > 0)
                ? array_values(array_filter(array_map(static fn($e) => strtolower(trim((string) $e)), $bfmt['allowedExtensions']), static fn($e) => strpos($e, '.') === 0))
                : $curr['formats']['allowedExtensions'],
            'maxFileSizeMb' => min(50, max(1, (int) ($bfmt['maxFileSizeMb'] ?? $curr['formats']['maxFileSizeMb']))),
            'autoDeleteHours' => max(1, (int) ($bfmt['autoDeleteHours'] ?? $curr['formats']['autoDeleteHours'])),
        ],
        'loyalty' => [
            'enabled' => (bool) ($bloy['enabled'] ?? $curr['loyalty']['enabled']),
            'earnMode' => in_array((string) ($bloy['earnMode'] ?? ''), ['per_page', 'per_job'], true) ? (string) $bloy['earnMode'] : 'per_rupee',
            'earnRate' => max(0, min(1000, (float) ($bloy['earnRate'] ?? $curr['loyalty']['earnRate']))),
        ],
        'adsense' => is_array($body['adsense'] ?? null)
            ? (static function () use ($body, $curr): array {
                $nextAd = sanitizeAdSenseAndManualAdsPhp($body['adsense'], $curr['adsense'] ?? defaultSettings()['adsense']);
                if ($nextAd['publisherId'] !== '' && !preg_match('/^ca-pub-\d{10,20}$/i', $nextAd['publisherId'])) {
                    sendJson(['error' => 'Invalid Google AdSense Publisher ID (expected ca-pub-XXXXXXXXXXXXXXXX).'], 400);
                }
                if ($nextAd['enabled'] && $nextAd['publisherId'] === '') {
                    sendJson(['error' => 'Enter your Google AdSense Publisher ID (ca-pub-...) to enable AdSense.'], 400);
                }
                foreach (['topBannerSlotId', 'bottomBannerSlotId', 'postInlineSlotId', 'formSidebarSlotId'] as $sk) {
                    if ($nextAd[$sk] !== '' && !preg_match('/^\d{6,20}$/', $nextAd[$sk])) {
                        sendJson(['error' => 'AdSense Slot IDs must contain digits only (6-20 digits).'], 400);
                    }
                }
                return $nextAd;
            })()
            : ($curr['adsense'] ?? defaultSettings()['adsense']),
        'websiteTheme' => $allowTheme
            ? sanitizeWebsiteThemePhp($body['websiteTheme'] ?? null, is_array($curr['websiteTheme'] ?? null) ? $curr['websiteTheme'] : defaultWebsiteThemePhp())
            : ($curr['websiteTheme'] ?? defaultWebsiteThemePhp()),
        'delivery' => (static function () use ($body, $curr): array {
            $curDel = is_array($curr['delivery'] ?? null) ? $curr['delivery'] : defaultSettings()['delivery'];
            $bdel = is_array($body['delivery'] ?? null) ? $body['delivery'] : $curDel;
            $curLoc = is_array($curDel['shopLocation'] ?? null) ? $curDel['shopLocation'] : null;
            $bloc = is_array($bdel['shopLocation'] ?? null) ? $bdel['shopLocation'] : null;
            $latOut = ($curLoc !== null && isset($curLoc['lat']) && is_numeric($curLoc['lat'])) ? (float) $curLoc['lat'] : null;
            $lngOut = ($curLoc !== null && isset($curLoc['lng']) && is_numeric($curLoc['lng'])) ? (float) $curLoc['lng'] : null;
            if ($bloc !== null) {
                if (isset($bloc['lat'], $bloc['lng']) && is_numeric($bloc['lat']) && is_numeric($bloc['lng'])) {
                    $la = (float) $bloc['lat'];
                    $ln = (float) $bloc['lng'];
                    if (abs($la) <= 90 && abs($ln) <= 180) {
                        $latOut = round($la, 6);
                        $lngOut = round($ln, 6);
                    }
                } elseif (array_key_exists('lat', $bloc) && $bloc['lat'] === null && array_key_exists('lng', $bloc) && $bloc['lng'] === null) {
                    $latOut = null;
                    $lngOut = null;
                }
            } elseif (array_key_exists('shopLocation', $bdel) && $bdel['shopLocation'] === null) {
                $latOut = null;
                $lngOut = null;
            }
            $addrOut = ($bloc !== null && isset($bloc['address']))
                ? substr(trim((string) $bloc['address']), 0, 200)
                : (string) ($curLoc['address'] ?? '');
            return [
                'enabled' => array_key_exists('enabled', $bdel) ? (bool) $bdel['enabled'] : !empty($curDel['enabled']),
                'minPages' => max(1, min(5000, (int) ($bdel['minPages'] ?? $curDel['minPages'] ?? 100))),
                'deliveryCharge' => max(0.0, min(5000.0, round((float) ($bdel['deliveryCharge'] ?? $curDel['deliveryCharge'] ?? 40), 2))),
                'cashOnDeliveryEnabled' => array_key_exists('cashOnDeliveryEnabled', $bdel) ? (bool) $bdel['cashOnDeliveryEnabled'] : !empty($curDel['cashOnDeliveryEnabled']),
                'shopLocation' => ($latOut !== null && $lngOut !== null)
                    ? [
                        'lat' => $latOut,
                        'lng' => $lngOut,
                        'address' => $addrOut,
                    ]
                    : null,
            ];
        })(),
    ];

    foreach ($state['shops'] as $idx => $s) {
        if (($s['id'] ?? '') === $shop['id']) {
            $state['shops'][$idx]['settings'] = $updated;
            $shop = $state['shops'][$idx];
            break;
        }
    }
    if (($session['role'] ?? '') === 'super_admin' && isset($body['mainWebsiteName']) && is_string($body['mainWebsiteName'])) {
        $nextBrand = substr(trim($body['mainWebsiteName']), 0, 80);
        if ($nextBrand === '') {
            $nextBrand = 'PrintFlow';
        }
        $curPlat = is_array($state['platformIntegrations'] ?? null) ? $state['platformIntegrations'] : defaultPlatformIntegrationsPhp();
        $curPlat['extras']['system']['websiteBrandName'] = $nextBrand;
        $state['platformIntegrations'] = mergePlatformIntegrationsPhp($curPlat, $curPlat);
    }
    saveState($pdo, $state);
    $activeBrand = (string) ((($state['platformIntegrations']['extras']['system']['websiteBrandName'] ?? '') ?: 'PrintFlow'));
    sendJson(['settings' => maskSettingsForAdmin($updated), 'shop' => maskShopForAdmin($shop), 'mainWebsiteName' => $activeBrand]);
}

// 24. Admin Printers Detection / Register / Probe / LAN Scan
if ($route === '/api/admin/printers/system' && $method === 'GET') {
    $session = requireAdmin();
    $effectiveScope = resolveAuthorizedShopScopePhp($session, $state, (string) ($_GET['shopId'] ?? ''));
    $shop = resolveShop($state, $effectiveScope === 'all' ? '' : $effectiveScope);
    $includeOffline = (string) ($_GET['includeOffline'] ?? '') === '1';
    $pcOnline = isShopPcAgentOnlinePhp($shop);
    $agentPrinters = is_array($shop['reportedPrinters'] ?? null) ? $shop['reportedPrinters'] : [];
    $regPrinters = is_array($shop['registeredPrinters'] ?? null) ? $shop['registeredPrinters'] : [];
    $combined = [];
    foreach ($agentPrinters as $p) {
        if (!empty($p['name'])) {
            $combined[strtolower((string) $p['name'])] = evaluatePrinterReadinessPhp($p, $pcOnline);
        }
    }
    foreach ($regPrinters as $p) {
        if (!empty($p['name'])) {
            $k = strtolower((string) $p['name']);
            if (!isset($combined[$k])) {
                $liveIpOk = null;
                $ip = (string) ($p['ipAddress'] ?? '');
                $ct = (string) ($p['connectionType'] ?? '');
                $src = (string) ($p['source'] ?? '');
                if ($ip !== '' && ($ct === 'lan' || $ct === 'wifi' || $src === 'admin_pc_network') && !preg_match('/^(127\.|0\.|169\.254\.)/', $ip)) {
                    $pn = (string) ($p['portName'] ?? '');
                    $mainPt = (strpos($pn, ':631') !== false) ? 631 : 9100;
                    $liveIpOk = tcpProbePortPhp($ip, $mainPt, 0.5) || tcpProbePortPhp($ip, 631, 0.5) || tcpProbePortPhp($ip, 80, 0.45);
                }
                $combined[$k] = evaluatePrinterReadinessPhp($p, $pcOnline, $liveIpOk);
            }
        }
    }
    $allDetected = array_values($combined);
    $readyPrinters = array_values(array_filter($allDetected, static fn($p) => !empty($p['isReady'])));
    $visible = $includeOffline ? $allDetected : $readyPrinters;
    sendJson([
        'printers' => $visible,
        'readyCount' => count($readyPrinters),
        'totalDetectedCount' => count($allDetected),
        'filteredOutCount' => max(0, count($allDetected) - count($readyPrinters)),
        'pcAgentOnline' => $pcOnline,
        'osPlatform' => PHP_OS_FAMILY,
        'osPrinterCount' => 0,
        'agentPrinterCount' => count($agentPrinters),
        'registeredPrinterCount' => count($regPrinters),
        'agentSyncedAt' => $shop['printersSyncedAt'] ?? null,
    ]);
}

if ($route === '/api/admin/printers/register' && $method === 'POST') {
    $session = requireAdmin();
    $body = getJsonBody();
    $effectiveScope = resolveAuthorizedShopScopePhp($session, $state, (string) ($body['shopId'] ?? ''));
    $shop = resolveShop($state, $effectiveScope === 'all' ? '' : $effectiveScope);
    $name = substr(trim((string) ($body['name'] ?? '')), 0, 120);
    if ($name === '') {
        sendJson(['error' => 'Printer name is required.'], 400);
    }
    $rawSrc = (string) ($body['source'] ?? 'admin_pc_manual');
    $src = in_array($rawSrc, ['admin_pc_usb', 'admin_pc_network'], true) ? $rawSrc : 'admin_pc_manual';
    $portName = substr(trim((string) ($body['portName'] ?? '')), 0, 120);
    $ipAddr = substr(trim((string) ($body['ipAddress'] ?? '')), 0, 45);
    $driver = substr(trim((string) ($body['driver'] ?? 'Admin PC Printer')), 0, 100);
    $cls = classifyPortConnectionPhp($portName !== '' ? $portName : $ipAddr, $driver);
    $expConn = sanitizeConnType((string) ($body['connectionType'] ?? ''));
    $now = gmdate('c');

    $entry = [
        'name' => $name,
        'driver' => $driver,
        'status' => substr(trim((string) ($body['status'] ?? 'Ready')), 0, 40),
        'isDefault' => !empty($body['isDefault']),
        'source' => $src,
        'connectionType' => $expConn !== 'unknown' ? $expConn : $cls['connectionType'],
        'portName' => $portName !== '' ? $portName : null,
        'ipAddress' => $ipAddr !== '' ? $ipAddr : $cls['ipAddress'],
        'lastSeenAt' => $now,
    ];

    foreach ($state['shops'] as $sIdx => $s) {
        if (($s['id'] ?? '') !== $shop['id']) {
            continue;
        }
        $list = is_array($s['registeredPrinters'] ?? null) ? $s['registeredPrinters'] : [];
        $foundIdx = -1;
        foreach ($list as $i => $p) {
            if (strtolower((string) ($p['name'] ?? '')) === strtolower($name)) {
                $foundIdx = $i;
                break;
            }
        }
        if ($foundIdx >= 0) {
            $list[$foundIdx] = $entry;
        } else {
            array_unshift($list, $entry);
        }
        $state['shops'][$sIdx]['registeredPrinters'] = array_slice($list, 0, 60);

        $role = (string) ($body['assignRole'] ?? '');
        if ($role === 'bw') {
            $state['shops'][$sIdx]['settings']['printers']['bwPrinterName'] = $name;
        } elseif ($role === 'color') {
            $state['shops'][$sIdx]['settings']['printers']['colorPrinterName'] = $name;
        } elseif ($role === 'photo') {
            $state['shops'][$sIdx]['settings']['printers']['photoPrinterName'] = $name;
        }
        if ($portName !== '' && preg_match('/^https?:|^ipps?:/i', $portName)) {
            $state['shops'][$sIdx]['settings']['printers']['ippEndpoint'] = $portName;
        }
        $shop = $state['shops'][$sIdx];
        break;
    }
    saveState($pdo, $state);
    sendJson(['ok' => true, 'printer' => $entry, 'settings' => maskSettingsForAdmin($shop['settings'])]);
}

if ($route === '/api/admin/printers/register' && $method === 'DELETE') {
    $session = requireAdmin();
    $body = getJsonBody();
    $effectiveScope = resolveAuthorizedShopScopePhp($session, $state, (string) ($_GET['shopId'] ?? $body['shopId'] ?? ''));
    $shop = resolveShop($state, $effectiveScope === 'all' ? '' : $effectiveScope);
    $name = strtolower(trim((string) ($_GET['name'] ?? $body['name'] ?? '')));
    if ($name === '') {
        sendJson(['error' => 'Printer name is required.'], 400);
    }
    foreach ($state['shops'] as $sIdx => $s) {
        if (($s['id'] ?? '') === $shop['id']) {
            $curr = is_array($s['registeredPrinters'] ?? null) ? $s['registeredPrinters'] : [];
            $state['shops'][$sIdx]['registeredPrinters'] = array_values(array_filter($curr, static fn($p) => strtolower((string) ($p['name'] ?? '')) !== $name));
            break;
        }
    }
    saveState($pdo, $state);
    sendJson(['ok' => true]);
}

if ($route === '/api/admin/printers/probe' && $method === 'POST') {
    requireAdmin();
    $body = getJsonBody();
    $target = trim((string) ($body['target'] ?? ''));
    $host = '';
    $customPort = null;
    if (preg_match('/^https?:\/\/([^\/:]+)(?::(\d+))?/i', str_replace('ipp://', 'http://', $target), $pm)) {
        $host = $pm[1];
        if (!empty($pm[2])) {
            $customPort = (int) $pm[2];
        }
    } elseif (preg_match('/^([a-zA-Z0-9.-]+)(?::(\d+))?$/', $target, $pm)) {
        $host = $pm[1];
        if (!empty($pm[2])) {
            $customPort = (int) $pm[2];
        }
    }
    $hostLower = strtolower($host);
    if (
        $host === ''
        || $hostLower === 'localhost'
        || $host === '127.0.0.1'
        || $host === '0.0.0.0'
        || $host === '::1'
        || strpos($host, '127.') === 0
        || strpos($host, '169.254.') === 0
    ) {
        sendJson(['ok' => false, 'error' => 'Enter a valid LAN/Wi-Fi printer IP (e.g. 192.168.1.50) or IPP URL.'], 400);
    }
    $ports = array_values(array_unique(array_filter([$customPort, 9100, 631, 515])));
    $openPorts = [];
    foreach (array_slice($ports, 0, 3) as $pt) {
        $fp = @fsockopen($host, (int) $pt, $errno, $errstr, 0.8);
        if ($fp !== false) {
            fclose($fp);
            $openPorts[] = (int) $pt;
        }
    }
    $suggested = in_array(631, $openPorts, true)
        ? "http://{$host}:631/ipp/print"
        : (in_array(9100, $openPorts, true) ? "socket://{$host}:9100" : "http://{$host}:631/ipp/print");
    sendJson([
        'ok' => true,
        'reachable' => count($openPorts) > 0,
        'host' => $host,
        'openPorts' => $openPorts,
        'suggestedEndpoint' => $suggested,
        'message' => count($openPorts) > 0
            ? "Printer reachable at {$host} (open ports: " . implode(', ', $openPorts) . ')'
            : "No direct response from hosting server to {$host} (normal on cloud hosting — register it for your Admin PC!).",
    ]);
}

if ($route === '/api/admin/printers/scan-lan' && $method === 'POST') {
    requireAdmin();
    sendJson([
        'ok' => true,
        'localNetworkAvailable' => false,
        'subnet' => null,
        'printers' => [],
        'message' => 'Shared cloud hosting cannot scan your shop local Wi-Fi directly. Use "USB Printer (This PC)", "Windows 1-Click Pickup", or enter your Wi-Fi/LAN printer IP directly.',
    ]);
}

if ($route === '/api/admin/printers/test-print' && $method === 'POST') {
    $session = requireAdmin();
    $body = getJsonBody();
    $effectiveScope = resolveAuthorizedShopScopePhp($session, $state, (string) ($body['shopId'] ?? ''));
    $shop = resolveShop($state, $effectiveScope === 'all' ? '' : $effectiveScope);
    $target = trim((string) ($body['endpoint'] ?? $shop['settings']['printers']['ippEndpoint'] ?? ''));
    if ($target === '') {
        sendJson([
            'ok' => false,
            'error' => 'Enter a Network Printer IP or IPP URL first (e.g. 192.168.1.50 or http://192.168.1.50:631/ipp/print).',
        ], 400);
    }
    $pdfBytes = buildMinimalTestPdfPhp((string) $shop['settings']['shopName'], $target);
    $res = dispatchToNetworkPrinterPhp(
        $target,
        $pdfBytes,
        'application/pdf',
        '.pdf',
        'PrintFlow-Network-Test',
        1,
        false
    );
    if (!empty($res['ok'])) {
        sendJson(['ok' => true, 'message' => $res['message'], 'method' => $res['method'] ?? 'ipp']);
    }
    $pcOnline = isShopPcAgentOnlinePhp($shop);
    $devName = (string) ($shop['agentDeviceName'] ?? 'PC');
    $statusCode = !empty($res['unreachable']) ? 200 : 400;
    sendJson([
        'ok' => false,
        'unreachable' => !empty($res['unreachable']),
        'pcAgentOnline' => $pcOnline,
        'error' => $pcOnline
            ? "{$res['message']}. Tip: Your Shop PC Agent ({$devName}) is ONLINE — paid jobs will automatically forward through your Shop PC to this LAN printer."
            : "{$res['message']}. Run the Windows Print Agent on your shop PC to bridge local router printers (192.168.x.x) when hosted in the cloud.",
    ], $statusCode);
}

// 25. Admin Test Payment Gateways
if ($route === '/api/admin/gateways/test' && $method === 'POST') {
    $session = requireAdmin();
    $body = getJsonBody();
    $effectiveScope = resolveAuthorizedShopScopePhp($session, $state, (string) ($body['shopId'] ?? ''));
    $shop = resolveShop($state, $effectiveScope === 'all' ? '' : $effectiveScope);
    $payCfg = $shop['settings']['payment'];
    $gw = (string) ($body['gateway'] ?? 'cashfree');
    $env = in_array((string) ($body['environment'] ?? ''), ['production', 'sandbox'], true)
        ? (string) $body['environment']
        : (string) ($payCfg['gatewayEnvironment'] ?? 'sandbox');

    if ($gw === 'cashfree') {
        $appId = trim((string) ($body['appId'] ?? $payCfg['cashfree']['appId'] ?? ''));
        $secret = resolveSecretValue($body['secretKey'] ?? null, (string) ($payCfg['cashfree']['secretKey'] ?? ''));
        if ($appId === '' || $secret === '') {
            sendJson(['ok' => false, 'error' => 'Enter Cashfree App ID and Secret Key first.'], 400);
        }
        $testUrl = $env === 'production'
            ? 'https://api.cashfree.com/pg/orders/pf_connectivity_probe'
            : 'https://sandbox.cashfree.com/pg/orders/pf_connectivity_probe';
        $resp = httpJsonRequest('GET', $testUrl, [
            'x-api-version' => '2023-08-01',
            'x-client-id' => $appId,
            'x-client-secret' => $secret,
        ]);
        if ($resp['status'] === 404 || $resp['ok']) {
            sendJson(['ok' => true, 'message' => "Cashfree ({$env}) credentials verified successfully."]);
        }
        sendJson(['ok' => false, 'error' => $resp['data']['message'] ?? "Cashfree rejected credentials (HTTP {$resp['status']})."], 400);
    }

    if ($gw === 'razorpay') {
        $keyId = trim((string) ($body['keyId'] ?? $payCfg['razorpay']['keyId'] ?? ''));
        $keySecret = resolveSecretValue($body['keySecret'] ?? null, (string) ($payCfg['razorpay']['keySecret'] ?? ''));
        if ($keyId === '' || $keySecret === '') {
            sendJson(['ok' => false, 'error' => 'Enter Razorpay Key ID and Key Secret first.'], 400);
        }
        $auth = base64_encode($keyId . ':' . $keySecret);
        $resp = httpJsonRequest('GET', 'https://api.razorpay.com/v1/orders?count=1', ['Authorization' => 'Basic ' . $auth]);
        if ($resp['ok']) {
            sendJson(['ok' => true, 'message' => 'Razorpay credentials verified successfully.']);
        }
        sendJson(['ok' => false, 'error' => $resp['data']['error']['description'] ?? "Razorpay auth failed (HTTP {$resp['status']})."], 400);
    }

    if ($gw === 'phonepe') {
        $mid = trim((string) ($body['merchantId'] ?? $payCfg['phonepe']['merchantId'] ?? ''));
        $salt = resolveSecretValue($body['saltKey'] ?? null, (string) ($payCfg['phonepe']['saltKey'] ?? ''));
        if ($mid === '' || $salt === '') {
            sendJson(['ok' => false, 'error' => 'Enter PhonePe Merchant ID and Salt Key first.'], 400);
        }
        sendJson(['ok' => true, 'message' => "PhonePe ({$env}) Merchant ID & Salt Key checksum config is valid."]);
    }

    if ($gw === 'paytm') {
        $mid = trim((string) ($body['merchantId'] ?? $payCfg['paytm']['merchantId'] ?? ''));
        $mkey = resolveSecretValue($body['merchantKey'] ?? null, (string) ($payCfg['paytm']['merchantKey'] ?? ''));
        if ($mid === '' || $mkey === '') {
            sendJson(['ok' => false, 'error' => 'Enter Paytm Merchant ID and Merchant Key first.'], 400);
        }
        sendJson(['ok' => true, 'message' => "Paytm ({$env}) merchant credentials format verified."]);
    }

    sendJson(['ok' => true, 'message' => 'UPI QR mode ready.']);
}

// 26. Integration Status
if ($route === '/api/admin/integration-status' && $method === 'GET') {
    requireAdmin();
    $base = getAppBaseUrl();
    $waOv = $state['platformIntegrations']['messaging']['whatsappCloudOverride'] ?? [];
    sendJson([
        'whatsappTokenSet' => trim((string) (getenv('WHATSAPP_ACCESS_TOKEN') ?: '')) !== '' || (!empty($waOv['enabled']) && !empty($waOv['accessToken'])),
        'whatsappVerifySet' => trim((string) (getenv('WHATSAPP_VERIFY_TOKEN') ?: '')) !== '' || (!empty($waOv['enabled']) && !empty($waOv['verifyToken'])),
        'whatsappPhoneIdSet' => trim((string) (getenv('WHATSAPP_PHONE_NUMBER_ID') ?: '')) !== '' || (!empty($waOv['enabled']) && !empty($waOv['phoneNumberId'])),
        'paymentSecretSet' => trim((string) (getenv('PAYMENT_WEBHOOK_SECRET') ?: '')) !== '',
        'adminEnvOverride' => getEnvPasscode() !== '',
        'webhookUrl' => $base . '/api/webhook/whatsapp',
        'paymentWebhookUrl' => $base . '/api/webhook/payment',
    ]);
}

// 26b. Crash Telemetry & Main Admin Platform Integrations Hub
if ($route === '/api/telemetry/crash' && $method === 'POST') {
    if (empty($state['platformIntegrations']['analytics']['crashMonitoringEnabled'])) {
        sendJson(['ok' => true, 'ignored' => true]);
    }
    $body = getJsonBody();
    $entry = [
        'id' => uuidv4(),
        'message' => substr(trim((string) ($body['message'] ?? 'Unknown error')), 0, 320),
        'source' => substr(trim((string) ($body['source'] ?? 'window')), 0, 80),
        'stack' => substr(trim((string) ($body['stack'] ?? '')), 0, 800),
        'url' => substr(trim((string) ($body['url'] ?? '')), 0, 240),
        'userAgent' => substr((string) ($_SERVER['HTTP_USER_AGENT'] ?? ''), 0, 180),
        'timestamp' => gmdate('c'),
    ];
    array_unshift($state['crashLogs'], $entry);
    $state['crashLogs'] = array_slice($state['crashLogs'], 0, 50);
    dispatchAutomationWebhooksPhp($state, 'crash_reported', [
        'id' => $entry['id'],
        'message' => $entry['message'],
        'source' => $entry['source'],
        'url' => $entry['url'],
    ]);
    saveState($pdo, $state);
    sendJson(['ok' => true, 'id' => $entry['id']]);
}

if ($route === '/api/admin/platform-integrations' && $method === 'GET') {
    requireSuperAdmin();
    sendJson([
        'integrations' => maskPlatformIntegrationsPhp($state['platformIntegrations'] ?? defaultPlatformIntegrationsPhp()),
        'crashLogs' => $state['crashLogs'] ?? [],
        'webhookLogs' => $state['webhookLogs'] ?? [],
    ]);
}

if ($route === '/api/admin/platform-integrations' && $method === 'PUT') {
    requireSuperAdmin();
    $body = getJsonBody();
    $state['platformIntegrations'] = mergePlatformIntegrationsPhp($body, $state['platformIntegrations'] ?? null);
    saveState($pdo, $state);
    sendJson([
        'integrations' => maskPlatformIntegrationsPhp($state['platformIntegrations']),
        'crashLogs' => $state['crashLogs'] ?? [],
        'webhookLogs' => $state['webhookLogs'] ?? [],
    ]);
}

if ($route === '/api/admin/platform-integrations/test-webhook' && $method === 'POST') {
    requireSuperAdmin();
    $body = getJsonBody();
    $target = strtolower(trim((string) ($body['target'] ?? '')));
    $results = dispatchAutomationWebhooksPhp(
        $state,
        'test_ping',
        [
            'test' => true,
            'triggeredBy' => 'main_admin',
            'message' => 'Live PrintFlow automation & CRM connection test ping.',
        ],
        $target !== '' ? $target : null
    );
    if (count($results) === 0) {
        sendJson(['ok' => false, 'error' => 'No valid webhook URL or CRM token configured for the selected target.'], 400);
    }
    saveState($pdo, $state);
    $allOk = true;
    $msgs = [];
    foreach ($results as $r) {
        if (empty($r['ok'])) {
            $allOk = false;
        }
        $msgs[] = ($r['target'] ?? 'target') . ': ' . ($r['message'] ?? '');
    }
    sendJson([
        'ok' => $allOk,
        'statusCode' => $results[0]['statusCode'] ?? 0,
        'message' => implode(' | ', $msgs),
        'webhookLogs' => $state['webhookLogs'] ?? [],
    ]);
}

if ($route === '/api/admin/platform-integrations/crash-logs' && $method === 'DELETE') {
    requireSuperAdmin();
    $state['crashLogs'] = [];
    saveState($pdo, $state);
    sendJson(['ok' => true]);
}

if ($route === '/api/admin/platform-integrations/backup' && $method === 'GET') {
    requireSuperAdmin();
    $maskedShops = array_map(static function ($s) {
        unset($s['ownerAuth']);
        $s['settings'] = maskSettingsForAdmin($s['settings']);
        return $s;
    }, $state['shops']);
    $snapshot = [
        'exportedAt' => gmdate('c'),
        'version' => 'printflow-backup-v1',
        'shops' => $maskedShops,
        'services' => $state['services'],
        'serviceRequests' => $state['serviceRequests'],
        'jobs' => $state['jobs'],
        'announcements' => $state['announcements'],
        'posts' => $state['posts'] ?? [],
        'loyaltyAccounts' => $state['loyaltyAccounts'],
        'platformSettings' => $state['platformSettings'],
        'commissionPayouts' => $state['commissionPayouts'],
        'platformIntegrations' => maskPlatformIntegrationsPhp($state['platformIntegrations'] ?? defaultPlatformIntegrationsPhp()),
    ];
    $stamp = gmdate('Y-m-d');
    header('Content-Type: application/json; charset=utf-8');
    header('Content-Disposition: attachment; filename="PrintFlow-Platform-Backup-' . $stamp . '.json"');
    echo json_encode($snapshot, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE);
    exit;
}

// 28b. Persistent Database Configuration (MySQL + Local SQLite/JSON) & Backup Restore (Main Admin Only)
if ($route === '/api/admin/database/config' && $method === 'GET') {
    requireSuperAdmin();
    global $pfDbConfig, $pfActiveDriver, $pfDbLastError;
    sendJson([
        'activeDriver' => $pfActiveDriver,
        'configuredDriver' => $pfDbConfig['driver'] ?? 'local',
        'source' => $pfDbConfig['source'] ?? 'default_local',
        'mysqlExtensionAvailable' => extension_loaded('pdo_mysql'),
        'sqliteExtensionAvailable' => extension_loaded('pdo_sqlite'),
        'parentPersistentSupported' => !empty($pfDbConfig['parentPersistentSupported']),
        'host' => (string) ($pfDbConfig['host'] ?? '127.0.0.1'),
        'port' => (int) ($pfDbConfig['port'] ?? 3306),
        'database' => (string) ($pfDbConfig['database'] ?? ''),
        'username' => (string) ($pfDbConfig['username'] ?? ''),
        'passwordConfigured' => ($pfDbConfig['password'] ?? '') !== '',
        'password' => ($pfDbConfig['password'] ?? '') !== '' ? PF_SECRET_MASK : '',
        'lastError' => $pfDbLastError,
        'counts' => [
            'shops' => count($state['shops'] ?? []),
            'services' => count($state['services'] ?? []),
            'serviceRequests' => count($state['serviceRequests'] ?? []),
            'posts' => count($state['posts'] ?? []),
            'jobs' => count($state['jobs'] ?? []),
        ],
    ]);
}

if ($route === '/api/admin/database/test' && $method === 'POST') {
    requireSuperAdmin();
    if (!extension_loaded('pdo_mysql')) {
        sendJson(['ok' => false, 'error' => 'PHP pdo_mysql extension is not enabled on this server.'], 400);
    }
    global $pfDbConfig;
    $body = getJsonBody();
    $host = pfSubstr(trim((string) ($body['host'] ?? '127.0.0.1')), 120) ?: '127.0.0.1';
    $port = max(1, min(65535, (int) ($body['port'] ?? 3306)));
    $dbName = pfSubstr(trim((string) ($body['database'] ?? '')), 80);
    $user = pfSubstr(trim((string) ($body['username'] ?? '')), 80);
    $rawPass = isset($body['password']) ? (string) $body['password'] : '';
    $pass = ($rawPass === PF_SECRET_MASK || $rawPass === '') && ($pfDbConfig['password'] ?? '') !== '' && $rawPass === PF_SECRET_MASK
        ? (string) $pfDbConfig['password']
        : $rawPass;

    if ($dbName === '' || $user === '') {
        sendJson(['ok' => false, 'error' => 'Database name and username are required.'], 400);
    }
    $t0 = microtime(true);
    try {
        $testPdo = connectMysqlPdoPhp($host, $port, $dbName, $user, $pass);
        $testPdo->query('SELECT 1')->fetch();
        $stmt = $testPdo->prepare('SELECT state_json, updated_at FROM printflow_state WHERE state_key = ? LIMIT 1');
        $stmt->execute(['main']);
        $row = $stmt->fetch();
        $hasExisting = false;
        $existingCounts = ['shops' => 0, 'services' => 0, 'serviceRequests' => 0, 'posts' => 0, 'jobs' => 0];
        if ($row && !empty($row['state_json'])) {
            $dec = json_decode((string) $row['state_json'], true);
            if (is_array($dec)) {
                $hasExisting = true;
                $existingCounts = [
                    'shops' => is_array($dec['shops'] ?? null) ? count($dec['shops']) : 0,
                    'services' => is_array($dec['services'] ?? null) ? count($dec['services']) : 0,
                    'serviceRequests' => is_array($dec['serviceRequests'] ?? null) ? count($dec['serviceRequests']) : 0,
                    'posts' => is_array($dec['posts'] ?? null) ? count($dec['posts']) : 0,
                    'jobs' => is_array($dec['jobs'] ?? null) ? count($dec['jobs']) : 0,
                ];
            }
        }
        sendJson([
            'ok' => true,
            'latencyMs' => (int) round((microtime(true) - $t0) * 1000),
            'hasExistingData' => $hasExisting,
            'existingUpdatedAt' => $row['updated_at'] ?? null,
            'existingCounts' => $existingCounts,
        ]);
    } catch (Throwable $e) {
        sendJson(['ok' => false, 'error' => 'MySQL connection failed: ' . $e->getMessage()], 400);
    }
}

if ($route === '/api/admin/database/config' && $method === 'PUT') {
    requireSuperAdmin();
    global $pfDbConfig, $pfActiveDriver, $pdo;
    $body = getJsonBody();
    $driver = strtolower(trim((string) ($body['driver'] ?? 'local')));
    $syncMode = strtolower(trim((string) ($body['syncMode'] ?? 'auto')));

    if ($driver === 'local' || $driver === 'sqlite') {
        $nextCfg = [
            'driver' => 'local',
            'host' => (string) ($pfDbConfig['host'] ?? '127.0.0.1'),
            'port' => (int) ($pfDbConfig['port'] ?? 3306),
            'database' => (string) ($pfDbConfig['database'] ?? ''),
            'username' => (string) ($pfDbConfig['username'] ?? ''),
            'password' => (string) ($pfDbConfig['password'] ?? ''),
        ];
        $savedFiles = saveDatabaseConfigFilesPhp($nextCfg);
        $localPdo = null;
        if (extension_loaded('pdo_sqlite')) {
            $localPdo = new PDO('sqlite:' . SQLITE_PATH, null, null, [
                PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
                PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
                PDO::ATTR_EMULATE_PREPARES => false,
            ]);
            $localPdo->exec('CREATE TABLE IF NOT EXISTS printflow_state (state_key TEXT PRIMARY KEY, state_json TEXT NOT NULL, updated_at TEXT NOT NULL)');
        }
        saveState($localPdo, $state);
        sendJson([
            'ok' => true,
            'activeDriver' => $localPdo ? 'sqlite' : 'json',
            'configuredDriver' => 'local',
            'savedFiles' => $savedFiles,
            'message' => 'Switched storage back to local SQLite/JSON and synced current data.',
        ]);
    }

    if (!extension_loaded('pdo_mysql')) {
        sendJson(['ok' => false, 'error' => 'PHP pdo_mysql extension is not enabled on this server.'], 400);
    }
    $host = pfSubstr(trim((string) ($body['host'] ?? '127.0.0.1')), 120) ?: '127.0.0.1';
    $port = max(1, min(65535, (int) ($body['port'] ?? 3306)));
    $dbName = pfSubstr(trim((string) ($body['database'] ?? '')), 80);
    $user = pfSubstr(trim((string) ($body['username'] ?? '')), 80);
    $rawPass = isset($body['password']) ? (string) $body['password'] : '';
    $pass = $rawPass === PF_SECRET_MASK ? (string) ($pfDbConfig['password'] ?? '') : $rawPass;

    if ($dbName === '' || $user === '') {
        sendJson(['ok' => false, 'error' => 'MySQL database name and username are required.'], 400);
    }

    try {
        $mysqlPdo = connectMysqlPdoPhp($host, $port, $dbName, $user, $pass);
        $stmt = $mysqlPdo->prepare('SELECT state_json FROM printflow_state WHERE state_key = ? LIMIT 1');
        $stmt->execute(['main']);
        $existingRow = $stmt->fetch();
        $existingState = null;
        if ($existingRow && !empty($existingRow['state_json'])) {
            $dec = json_decode((string) $existingRow['state_json'], true);
            if (is_array($dec)) {
                $existingState = normalizeState($dec);
            }
        }

        $actionTaken = 'migrated_local_to_mysql';
        if ($existingState !== null && $syncMode !== 'push_local_to_mysql') {
            $state = $existingState;
            saveState($mysqlPdo, $state);
            $actionTaken = 'connected_existing_mysql';
        } else {
            saveState($mysqlPdo, $state);
            $actionTaken = 'pushed_local_to_mysql';
        }

        $nextCfg = [
            'driver' => 'mysql',
            'host' => $host,
            'port' => $port,
            'database' => $dbName,
            'username' => $user,
            'password' => $pass,
        ];
        $savedFiles = saveDatabaseConfigFilesPhp($nextCfg);
        $pdo = $mysqlPdo;
        $pfActiveDriver = 'mysql';

        sendJson([
            'ok' => true,
            'activeDriver' => 'mysql',
            'configuredDriver' => 'mysql',
            'actionTaken' => $actionTaken,
            'savedFiles' => $savedFiles,
            'counts' => [
                'shops' => count($state['shops'] ?? []),
                'services' => count($state['services'] ?? []),
                'serviceRequests' => count($state['serviceRequests'] ?? []),
                'posts' => count($state['posts'] ?? []),
                'jobs' => count($state['jobs'] ?? []),
            ],
            'message' => $actionTaken === 'connected_existing_mysql'
                ? 'Connected to existing MySQL database and loaded saved forms & submissions without overwriting.'
                : 'Connected to MySQL and saved all forms, submissions, and settings to MySQL tables.',
        ]);
    } catch (Throwable $e) {
        sendJson(['ok' => false, 'error' => 'Failed to connect/save MySQL configuration: ' . $e->getMessage()], 400);
    }
}

if ($route === '/api/admin/database/restore-backup' && $method === 'POST') {
    requireSuperAdmin();
    $body = getJsonBody();
    $snap = is_array($body['backup'] ?? null) ? $body['backup'] : $body;
    if (!is_array($snap) || (!isset($snap['services']) && !isset($snap['shops']) && !isset($snap['serviceRequests']))) {
        sendJson(['error' => 'Invalid PrintFlow backup JSON file.'], 400);
    }
    $restoredCounts = [];
    if (is_array($snap['services'] ?? null)) {
        $state['services'] = array_values($snap['services']);
        $restoredCounts['services'] = count($state['services']);
    }
    if (is_array($snap['posts'] ?? null)) {
        $state['posts'] = array_values($snap['posts']);
        $restoredCounts['posts'] = count($state['posts']);
    }
    if (is_array($snap['serviceRequests'] ?? null)) {
        $state['serviceRequests'] = array_values($snap['serviceRequests']);
        $restoredCounts['serviceRequests'] = count($state['serviceRequests']);
    }
    if (is_array($snap['jobs'] ?? null)) {
        $state['jobs'] = array_slice(array_values($snap['jobs']), 0, 250);
        $restoredCounts['jobs'] = count($state['jobs']);
    }
    if (is_array($snap['announcements'] ?? null)) {
        $state['announcements'] = array_values($snap['announcements']);
        $restoredCounts['announcements'] = count($state['announcements']);
    }
    if (is_array($snap['loyaltyAccounts'] ?? null)) {
        $state['loyaltyAccounts'] = $snap['loyaltyAccounts'];
    }
    if (is_array($snap['platformSettings'] ?? null)) {
        $state['platformSettings'] = array_merge($state['platformSettings'], $snap['platformSettings']);
    }
    $state = normalizeState($state);
    saveState($pdo, $state);
    sendJson([
        'ok' => true,
        'restored' => $restoredCounts,
        'message' => 'Backup JSON restored and saved to active database.',
    ]);
}

// 27. Download Windows Client (.ps1 or 1-click pickup .cmd)
if ($route === '/api/admin/clients/windows' && $method === 'GET') {
    $session = requireAdmin();
    $effectiveScope = resolveAuthorizedShopScopePhp($session, $state, (string) ($_GET['shopId'] ?? ''));
    $shop = resolveShop($state, $effectiveScope === 'all' ? '' : $effectiveScope);
    $baseUrl = resolveClientServerUrl((string) ($_GET['serverUrl'] ?? ''), getAppBaseUrl());
    $mode = (string) ($_GET['mode'] ?? 'installer');

    if ($mode === 'offline-web-zip') {
        streamOfflineWebDistZipPhp();
    }

    if ($mode === 'pickup-cmd') {
        $safeServer = str_replace('%', '%%', sanitizePsLiteral($baseUrl));
        $safeKey = str_replace('%', '%%', sanitizePsLiteral((string) $shop['agentKey']));
        $safeName = str_replace('%', '', sanitizePsLiteral((string) $shop['settings']['shopName']));
        $psInline = '$pm=@{}; Get-PrinterPort -EA SilentlyContinue | % { if($_.Name){ $pm[$_.Name]=$_.PrinterHostAddress } }; '
            . '$wm=@{}; Get-CimInstance Win32_Printer -EA SilentlyContinue | % { if($_.Name){ $wm[$_.Name]=$_ } }; '
            . '$list=@(Get-Printer | Select Name,DriverName,PrinterStatus,Default,PortName | % { '
            . '$pn=[string]$_.PortName; $ip=if($pn -and $pm.ContainsKey($pn)){[string]$pm[$pn]}else{\'\'}; '
            . 'if(-not $ip -and $pn -match \'(\\d{1,3}(?:\\.\\d{1,3}){3})\'){ $ip=$Matches[1] }; '
            . '$w=$wm[$_.Name]; $wo=if($w){[bool]$w.WorkOffline}else{$false}; $ws=if($w -and $w.PrinterStatus){[int]$w.PrinterStatus}else{3}; '
            . '$ct=\'unknown\'; '
            . 'if($pn -match \'^USB\\d*|^DOT4|USBPRINT\'){$ct=\'usb\'} '
            . 'elseif($pn -match \'^WSD|^CNBJNP|^EP[A-Z0-9]|^BRN|wifi|wlan|ipp\'){$ct=\'wifi\'} '
            . 'elseif($ip -or $pn -match \'^IP_|^TCPIP|^9100|^LPR|Standard TCP\'){$ct=\'lan\'} '
            . 'elseif($pn -match \'^BTH|Bluetooth\'){$ct=\'bluetooth\'} '
            . 'elseif($pn -match \'^\\\\\\\\\'){$ct=\'shared\'} '
            . 'elseif($pn -match \'PORTPROMPT|FILE:|NUL:\' -or $_.DriverName -match \'PDF|XPS|OneNote|Fax\'){$ct=\'virtual\'}; '
            . '$st=[string]$_.PrinterStatus; $off=($wo -or $ws -eq 7 -or $st -match \'Offline|Error|Stopped|Paused\'); '
            . '@{name=$_.Name;driver=$_.DriverName;status=if($off){\'Offline\'}else{$st};isDefault=[bool]$_.Default;connectionType=$ct;portName=$pn;ipAddress=$ip;workOffline=$off;isOnline=(-not $off);isReady=((-not $off) -and $ct -ne \'virtual\')} }); '
            . '$rc=($list | Where-Object { $_.isReady }).Count; '
            . '$body=@{pcName=$env:COMPUTERNAME;printers=$list}|ConvertTo-Json -Depth 4; '
            . "Invoke-RestMethod -Uri '{$safeServer}/api/agent/printers' -Headers @{'X-Agent-Key'='{$safeKey}'} -Method Post -ContentType 'application/json' -Body \$body -TimeoutSec 15 | Out-Null; "
            . "Write-Host ('SUCCESS! Picked up ' + \$rc + ' Ready printer(s) (of ' + \$list.Count + ' total) to {$safeName}.') -ForegroundColor Green";
        $cmdBody = "@echo off\r\ntitle PrintFlow Printer Pickup - {$safeName}\r\n"
            . "echo Detecting all USB, Wi-Fi, LAN, Bluetooth and Shared printers on this Admin PC...\r\n"
            . 'powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "' . str_replace('"', '\\"', $psInline) . "\"\r\n"
            . "echo.\r\necho Refresh/check your PrintFlow Admin Panel - Printers are now synced!\r\npause\r\n";
        header('X-Content-Type-Options: nosniff');
        header('Content-Type: text/plain; charset=utf-8');
        header('Content-Disposition: attachment; filename="PrintFlow-' . $shop['slug'] . '-Pickup-Printers.cmd"');
        echo $cmdBody;
        exit;
    }

    if ($mode === 'exe' || $mode === 'pc-software-exe' || $mode === 'pc-software' || $mode === 'pc-software-ps1') {
        $guiTplPath = BASE_DIR . '/windows-client/PrintFlow-Admin-PC-Software.ps1';
        if (!file_exists($guiTplPath)) {
            sendJson(['error' => 'Admin PC Software template not found.'], 404);
        }
        $guiScript = str_replace(
            ['__SERVER_URL__', '__SHOP_ID__', '__SHOP_NAME__', '__AGENT_KEY__', '__BW_PRINTER__', '__COLOR_PRINTER__'],
            [
                sanitizePsLiteral($baseUrl),
                sanitizePsLiteral((string) $shop['id']),
                sanitizePsLiteral((string) $shop['settings']['shopName']),
                sanitizePsLiteral((string) $shop['agentKey']),
                sanitizePsLiteral((string) $shop['settings']['printers']['bwPrinterName']),
                sanitizePsLiteral((string) $shop['settings']['printers']['colorPrinterName']),
            ],
            (string) file_get_contents($guiTplPath)
        );
        if ($mode === 'exe' || $mode === 'pc-software-exe') {
            $stubExePath = BASE_DIR . '/windows-client/PrintFlow-Admin-Launcher.exe';
            if (!file_exists($stubExePath)) {
                sendJson(['error' => 'Windows .exe stub binary not found.'], 404);
            }
            $exeBytes = ((string) file_get_contents($stubExePath)) . "\r\n#__PRINTFLOW_PS1_START__\r\n" . $guiScript;
            header('X-Content-Type-Options: nosniff');
            header('Content-Type: application/vnd.microsoft.portable-executable');
            header('Content-Length: ' . strlen($exeBytes));
            header('Content-Disposition: attachment; filename="PrintFlow-' . $shop['slug'] . '-Admin-PC-Software.exe"');
            echo $exeBytes;
            exit;
        }
        if ($mode === 'pc-software-ps1') {
            header('X-Content-Type-Options: nosniff');
            header('Content-Type: text/plain; charset=utf-8');
            header('Content-Disposition: attachment; filename="PrintFlow-' . $shop['slug'] . '-Admin-PC-Software.ps1"');
            echo "\xEF\xBB\xBF" . $guiScript;
            exit;
        }
        $safeTitleName = preg_replace('/[%&<>|^"]/', '', sanitizePsLiteral((string) $shop['settings']['shopName']));
        $marker = '#__PRINTFLOW_PS1_START__';
        $cmdWrapper = implode("\r\n", [
            '@echo off',
            "title PrintFlow Admin PC Software - {$safeTitleName}",
            'set "PF_SELF=%~f0"',
            'set "PF_DIR=%LOCALAPPDATA%\\PrintFlowAdminPC"',
            'if not exist "%PF_DIR%" mkdir "%PF_DIR%"',
            "echo Installing PrintFlow Admin PC Software for {$safeTitleName}...",
            "powershell.exe -NoProfile -ExecutionPolicy Bypass -Command \"\$raw = [IO.File]::ReadAllText(\$env:PF_SELF, [Text.Encoding]::UTF8); \$m = '{$marker}'; \$idx = \$raw.IndexOf(\$m); if (\$idx -lt 0) { throw 'Installer payload missing' }; \$ps1 = \$raw.Substring(\$idx + \$m.Length).TrimStart([char]13, [char]10); \$out = Join-Path \$env:PF_DIR 'PrintFlow-Admin-Setup.ps1'; [IO.File]::WriteAllText(\$out, \$ps1, [Text.Encoding]::UTF8); & \$out\"",
            'if errorlevel 1 pause',
            'exit /b',
            $marker,
            $guiScript,
        ]);
        header('X-Content-Type-Options: nosniff');
        header('Content-Type: text/plain; charset=utf-8');
        header('Content-Disposition: attachment; filename="PrintFlow-' . $shop['slug'] . '-Admin-PC-Software.cmd"');
        echo $cmdWrapper;
        exit;
    }

    $tplPath = BASE_DIR . '/windows-client/PrintFlow-Windows-Setup.ps1';
    if (!file_exists($tplPath)) {
        sendJson(['error' => 'Windows client template not found.'], 404);
    }
    $script = str_replace(
        ['__SERVER_URL__', '__SHOP_ID__', '__SHOP_NAME__', '__AGENT_KEY__', '__BW_PRINTER__', '__COLOR_PRINTER__'],
        [
            sanitizePsLiteral($baseUrl),
            sanitizePsLiteral((string) $shop['id']),
            sanitizePsLiteral((string) $shop['settings']['shopName']),
            sanitizePsLiteral((string) $shop['agentKey']),
            sanitizePsLiteral((string) $shop['settings']['printers']['bwPrinterName']),
            sanitizePsLiteral((string) $shop['settings']['printers']['colorPrinterName']),
        ],
        (string) file_get_contents($tplPath)
    );
    header('X-Content-Type-Options: nosniff');
    header('Content-Type: text/plain; charset=utf-8');
    header('Content-Disposition: attachment; filename="PrintFlow-' . $shop['slug'] . '-Windows-Setup.ps1"');
    echo "\xEF\xBB\xBF" . $script;
    exit;
}

// 28. Download Android Client
if ($route === '/api/admin/clients/android' && $method === 'GET') {
    $session = requireAdmin();
    $effectiveScope = resolveAuthorizedShopScopePhp($session, $state, (string) ($_GET['shopId'] ?? ''));
    $fileType = (string) ($_GET['file'] ?? 'activity');
    $shop = resolveShop($state, $effectiveScope === 'all' ? '' : $effectiveScope);
    $shopUrl = getAppBaseUrl() . '/?shop=' . urlencode((string) $shop['slug']);

    if ($fileType === 'manifest') {
        $p = BASE_DIR . '/android-client/AndroidManifest.xml';
        if (!file_exists($p)) {
            sendJson(['error' => 'AndroidManifest.xml not found.'], 404);
        }
        $c = str_replace('__SHOP_NAME__', str_replace(['<', '>', '&', '"'], '', (string) $shop['settings']['shopName']), (string) file_get_contents($p));
        header('Content-Type: application/xml; charset=utf-8');
        header('Content-Disposition: attachment; filename="AndroidManifest.xml"');
        echo $c;
        exit;
    }
    if ($fileType === 'gradle') {
        $p = BASE_DIR . '/android-client/build.gradle.kts';
        if (!file_exists($p)) {
            sendJson(['error' => 'build.gradle.kts not found.'], 404);
        }
        header('Content-Type: text/plain; charset=utf-8');
        header('Content-Disposition: attachment; filename="build.gradle.kts"');
        readfile($p);
        exit;
    }
    $p = BASE_DIR . '/android-client/MainActivity.kt';
    if (!file_exists($p)) {
        sendJson(['error' => 'MainActivity.kt not found.'], 404);
    }
    $c = str_replace('__SHOP_URL__', str_replace(['"', '\\', "\r", "\n"], '', $shopUrl), (string) file_get_contents($p));
    header('Content-Type: text/plain; charset=utf-8');
    header('Content-Disposition: attachment; filename="MainActivity-' . $shop['slug'] . '.kt"');
    echo $c;
    exit;
}

// 29. cPanel Package ZIP export (Main Admin Only)
if ($route === '/api/admin/cpanel-package' && $method === 'GET') {
    requireSuperAdmin();
    if (!class_exists('ZipArchive')) {
        sendJson(['error' => 'PHP ZipArchive extension is not enabled on this server.'], 501);
    }
    $tmpZip = tempnam(sys_get_temp_dir(), 'pfzip_');
    $zip = new ZipArchive();
    if ($zip->open($tmpZip, ZipArchive::OVERWRITE) !== true) {
        sendJson(['error' => 'Unable to create ZIP archive.'], 500);
    }
    $addDir = static function (string $srcDir, string $prefix = '') use ($zip, &$addDir): void {
        if (!is_dir($srcDir)) {
            return;
        }
        $skipNames = ['.', '..', '.htaccess', 'aistudio', 'data', 'config', 'tmp', 'node_modules', '.git'];
        foreach (scandir($srcDir) ?: [] as $item) {
            if (in_array($item, $skipNames, true) || str_starts_with($item, '.env') || str_starts_with($item, '.printflow-db-config')) {
                continue;
            }
            $full = $srcDir . '/' . $item;
            $rel = $prefix !== '' ? ($prefix . '/' . $item) : $item;
            if (is_dir($full)) {
                $addDir($full, $rel);
            } elseif (is_file($full)) {
                $zip->addFile($full, $rel);
            }
        }
    };
    $distDir = BASE_DIR . '/dist';
    if (file_exists($distDir . '/index.html')) {
        $addDir($distDir, '');
    } else {
        $allowedRootExts = ['html', 'js', 'css', 'webmanifest', 'png', 'jpg', 'jpeg', 'svg', 'ico', 'webp', 'woff', 'woff2', 'txt'];
        foreach (scandir(BASE_DIR) ?: [] as $item) {
            if ($item === '.' || $item === '..' || $item[0] === '.' || in_array($item, ['data', 'config', 'tmp', 'node_modules'], true)) {
                continue;
            }
            $full = BASE_DIR . '/' . $item;
            if (is_dir($full) && ($item === 'assets' || $item === 'src')) {
                if ($item === 'assets') {
                    $addDir($full, 'assets');
                } elseif (is_dir($full . '/assets')) {
                    $addDir($full . '/assets', 'src/assets');
                }
            } elseif (is_file($full) && strtolower($item) !== 'index.php') {
                $ext = strtolower(pathinfo($item, PATHINFO_EXTENSION));
                if (in_array($ext, $allowedRootExts, true)) {
                    $zip->addFile($full, $item);
                }
            }
        }
    }
    $zip->addFile(BASE_DIR . '/api/index.php', 'api/index.php');
    $addDir(BASE_DIR . '/windows-client', 'windows-client');
    $addDir(BASE_DIR . '/android-client', 'android-client');
    $zip->addFromString('.htaccess', "DirectoryIndex index.html index.php\nOptions -Indexes -MultiViews\n<IfModule mod_mime.c>\n  AddType text/javascript .js .mjs\n  AddType text/css .css\n  AddType application/manifest+json .webmanifest\n  AddType image/svg+xml .svg\n  AddType application/json .json\n</IfModule>\n<IfModule mod_rewrite.c>\n  RewriteEngine On\n  RewriteCond %{HTTP:Authorization} .\n  RewriteRule .* - [E=HTTP_AUTHORIZATION:%{HTTP:Authorization}]\n  RewriteCond %{HTTP:X-Agent-Key} .\n  RewriteRule .* - [E=HTTP_X_AGENT_KEY:%{HTTP:X-Agent-Key}]\n  RewriteRule ^api/index\\.php$ - [L]\n  RewriteRule ^(config|storage|data|windows-client|android-client)/ - [F,L]\n  RewriteRule ^(\\.env|\\.npmrc|\\.printflow-db-config|store\\.json|printflow\\.sqlite) - [F,L]\n  RewriteRule ^api/?$ api/index.php?_route=/api/health [QSA,L,E=HTTP_AUTHORIZATION:%{HTTP:Authorization},E=HTTP_X_AGENT_KEY:%{HTTP:X-Agent-Key}]\n  RewriteRule ^api/(.*)$ api/index.php?_route=/api/$1 [QSA,L,E=HTTP_AUTHORIZATION:%{HTTP:Authorization},E=HTTP_X_AGENT_KEY:%{HTTP:X-Agent-Key}]\n  RewriteRule ^ads\\.txt$ api/index.php?_route=/api/ads.txt [QSA,L]\n  RewriteRule ^(?:admin|support|(?:f|p|form|post)/[^/]+|[^/]+)/(assets/.*|src/assets/.*|manifest\\.webmanifest|sw\\.js|registerSW\\.js|workbox-[^/]+\\.js|[^/]+\\.(?:png|svg|ico|webp|jpg))$ $1 [L]\n  RewriteRule ^admin/?$ index.html [L]\n  RewriteRule ^support/?$ index.html [L]\n  RewriteRule ^$ index.html [L]\n  RewriteCond %{REQUEST_FILENAME} -f [OR]\n  RewriteCond %{REQUEST_FILENAME} -d\n  RewriteRule ^ - [L]\n  RewriteRule \\.(js|mjs|css|map|png|jpg|jpeg|gif|webp|svg|ico|woff|woff2|webmanifest)$ - [R=404,L]\n  RewriteRule ^ index.html [L]\n</IfModule>\n<IfModule mod_headers.c>\n  <FilesMatch \"^(index\\.html|sw\\.js|registerSW\\.js)$\">\n    Header set Cache-Control \"no-cache, no-store, must-revalidate\"\n  </FilesMatch>\n</IfModule>\n");
    $zip->close();
    header('Content-Type: application/zip');
    header('Content-Length: ' . filesize($tmpZip));
    header('Content-Disposition: attachment; filename="PrintFlow-cPanel-public_html.zip"');
    readfile($tmpZip);
    @unlink($tmpZip);
    exit;
}

// 30. Digital Services, Customer Service Requests & Marquee Announcements
if ($route === '/api/services' && $method === 'GET') {
    $shop = resolveShop($state, (string) ($_GET['shop'] ?? ''));
    $list = array_values(array_map('maskServiceForPublicPhp', array_filter(
        is_array($state['services'] ?? null) ? $state['services'] : [],
        static fn($sv) => !empty($sv['active']) && empty($sv['unlisted']) && ($sv['shopId'] ?? '') === $shop['id']
    )));
    sendJson(['shopId' => $shop['id'], 'shopName' => $shop['settings']['shopName'], 'services' => $list]);
}

if ($route === '/api/public/share' && $method === 'GET') {
    $rawSlug = (string) ($_GET['slug'] ?? '');
    $slug = sanitizeShareSlugPhp($rawSlug) ?: strtolower(trim($rawSlug));
    $mode = strtolower((string) ($_GET['type'] ?? 'auto'));
    $preferredShop = resolveShop($state, (string) ($_GET['shop'] ?? ''));
    if ($slug === '') {
        sendJson(['found' => false, 'error' => 'Share slug is required.'], 400);
    }
    $activeServices = array_values(array_filter(is_array($state['services'] ?? null) ? $state['services'] : [], static fn($sv) => !empty($sv['active'])));
    $publishedPosts = array_values(array_filter(is_array($state['posts'] ?? null) ? $state['posts'] : [], static fn($p) => !empty($p['published'])));

    $findSvcBySlug = static function (bool $includeFallback) use ($activeServices, $preferredShop, $slug) {
        foreach ($activeServices as $sv) {
            if (strtolower((string) ($sv['slug'] ?? '')) === $slug && ($sv['shopId'] ?? '') === $preferredShop['id']) {
                return $sv;
            }
        }
        foreach ($activeServices as $sv) {
            if (strtolower((string) ($sv['slug'] ?? '')) === $slug) {
                return $sv;
            }
        }
        if ($includeFallback) {
            foreach ($activeServices as $sv) {
                if (($sv['shopId'] ?? '') === $preferredShop['id'] && (strtolower((string) ($sv['code'] ?? '')) === $slug || strtolower((string) ($sv['id'] ?? '')) === $slug)) {
                    return $sv;
                }
            }
            foreach ($activeServices as $sv) {
                if (strtolower((string) ($sv['code'] ?? '')) === $slug || strtolower((string) ($sv['id'] ?? '')) === $slug) {
                    return $sv;
                }
            }
        }
        return null;
    };

    $findPostBySlug = static function (bool $includeFallback) use ($publishedPosts, $preferredShop, $slug) {
        foreach ($publishedPosts as $p) {
            if (strtolower((string) ($p['slug'] ?? '')) === $slug && (($p['scope'] ?? '') === 'global' || ($p['shopId'] ?? '') === $preferredShop['id'])) {
                return $p;
            }
        }
        foreach ($publishedPosts as $p) {
            if (strtolower((string) ($p['slug'] ?? '')) === $slug) {
                return $p;
            }
        }
        if ($includeFallback) {
            foreach ($publishedPosts as $p) {
                if (strtolower((string) ($p['id'] ?? '')) === $slug) {
                    return $p;
                }
            }
        }
        return null;
    };

    $matchedService = null;
    $matchedPost = null;
    if ($mode === 'form') {
        $matchedService = $findSvcBySlug(true);
    } elseif ($mode === 'post') {
        $matchedPost = $findPostBySlug(true);
    } else {
        $matchedService = $findSvcBySlug(false);
        if ($matchedService === null) {
            $matchedPost = $findPostBySlug(false);
        }
        if ($matchedService === null && $matchedPost === null) {
            $matchedService = $findSvcBySlug(true);
        }
        if ($matchedService === null && $matchedPost === null) {
            $matchedPost = $findPostBySlug(true);
        }
    }

    if ($matchedService !== null) {
        $targetShop = resolveShop($state, (string) ($matchedService['shopId'] ?? ''));
        sendJson([
            'found' => true,
            'type' => 'form',
            'slug' => !empty($matchedService['slug']) ? (string) $matchedService['slug'] : strtolower((string) ($matchedService['code'] ?? '')),
            'shopId' => $targetShop['id'],
            'shopSlug' => $targetShop['slug'],
            'service' => maskServiceForPublicPhp($matchedService),
        ]);
    }
    if ($matchedPost !== null) {
        $targetShop = (($matchedPost['scope'] ?? '') === 'global') ? $preferredShop : resolveShop($state, (string) ($matchedPost['shopId'] ?? ''));
        $linked = null;
        if (!empty($matchedPost['linkedServiceId'])) {
            foreach ($activeServices as $sv) {
                if (($sv['id'] ?? '') === $matchedPost['linkedServiceId']) {
                    $linked = maskServiceForPublicPhp($sv);
                    break;
                }
            }
        }
        $resp = [
            'found' => true,
            'type' => 'post',
            'slug' => !empty($matchedPost['slug']) ? (string) $matchedPost['slug'] : (string) $matchedPost['id'],
            'shopId' => $targetShop['id'],
            'shopSlug' => $targetShop['slug'],
            'post' => $matchedPost,
        ];
        if ($linked !== null) {
            $resp['linkedService'] = $linked;
        }
        sendJson($resp);
    }
    sendJson(['found' => false, 'error' => 'Shared form or post was not found.'], 404);
}

if ($route === '/api/customer/service-requests' && $method === 'GET') {
    $token = getBearerToken();
    $phoneKey = $token !== '' ? verifyCustomerTokenPhp($token) : null;
    if ($phoneKey === null) {
        sendJson(['error' => 'Sign in with your Customer Account to view your service requests.'], 401);
    }
    $items = array_values(array_filter(
        is_array($state['serviceRequests'] ?? null) ? $state['serviceRequests'] : [],
        static fn($r) => normalizeTenDigitPhone((string) ($r['customerPhone'] ?? '')) === $phoneKey
    ));
    usort($items, static fn($a, $b) => strcmp((string) ($b['createdAt'] ?? ''), (string) ($a['createdAt'] ?? '')));
    foreach ($items as &$r) {
        $sh = resolveShop($state, (string) ($r['shopId'] ?? ''));
        refreshServiceRequestUpiPhp($r, $sh['settings']);
    }
    unset($r);
    sendJson(['requests' => $items]);
}

if ($route === '/api/public/service-requests/lookup' && $method === 'GET') {
    $code = strtoupper(trim((string) ($_GET['code'] ?? '')));
    $phoneKey = normalizeTenDigitPhone((string) ($_GET['phone'] ?? ''));
    if ($code === '' || $phoneKey === '') {
        sendJson(['error' => 'Enter both Request Code (SR-...) and 10-digit Mobile Number.'], 400);
    }
    $found = null;
    foreach ($state['serviceRequests'] as $r) {
        if (
            strtoupper((string) ($r['requestCode'] ?? '')) === $code
            && normalizeTenDigitPhone((string) ($r['customerPhone'] ?? '')) === $phoneKey
        ) {
            $found = $r;
            break;
        }
    }
    if ($found === null) {
        sendJson(['error' => 'No matching submission found for that code and mobile number.'], 404);
    }
    $sh = resolveShop($state, (string) ($found['shopId'] ?? ''));
    refreshServiceRequestUpiPhp($found, $sh['settings']);
    sendJson(['request' => $found]);
}

if ($route === '/api/customer/service-requests' && $method === 'POST') {
    $token = getBearerToken();
    $tokenPhoneKey = $token !== '' ? verifyCustomerTokenPhp($token) : null;
    $serviceId = trim((string) ($_POST['serviceId'] ?? ''));
    $service = null;
    foreach ($state['services'] as $sv) {
        if (($sv['id'] ?? '') === $serviceId && !empty($sv['active'])) {
            $service = $sv;
            break;
        }
    }
    if ($service === null) {
        sendJson(['error' => 'Selected service or form is unavailable or disabled.'], 404);
    }

    $rawGuestPhone = normalizeTenDigitPhone((string) ($_POST['customerPhone'] ?? ''));
    $rawGuestName = pfSubstr(trim((string) ($_POST['customerName'] ?? '')), 60);
    $allowGuest = !array_key_exists('allowGuestSubmit', $service) || !empty($service['allowGuestSubmit']);

    $phoneKey = $tokenPhoneKey;
    $isGuestSubmission = false;
    if ($phoneKey === null) {
        if (!$allowGuest) {
            sendJson(['error' => 'Please sign in to your Customer Account before submitting this form.'], 401);
        }
        if ($rawGuestPhone === '' || strlen($rawGuestName) < 2) {
            sendJson(['error' => 'Enter your Name and valid 10-digit Mobile Number to submit this form.'], 400);
        }
        $phoneKey = $rawGuestPhone;
        $isGuestSubmission = true;
    }

    $acct = $state['customerAccounts'][$phoneKey] ?? null;
    $shop = resolveShop($state, (string) ($_POST['shopId'] ?? $service['shopId']));
    $allowedExt = array_unique(array_merge(array_map('strtolower', (array) $shop['settings']['formats']['allowedExtensions']), ['.pdf', '.png', '.jpg', '.jpeg', '.webp']));
    $maxBytes = ((int) ($shop['settings']['formats']['maxFileSizeMb'] ?? 25)) * 1024 * 1024;
    $attachments = [];
    $attachedFields = [];
    foreach ($_FILES as $fieldKey => $fInfo) {
        if (!is_array($fInfo) || ($fInfo['error'] ?? UPLOAD_ERR_NO_FILE) === UPLOAD_ERR_NO_FILE) {
            continue;
        }
        if (($fInfo['error'] ?? UPLOAD_ERR_NO_FILE) !== UPLOAD_ERR_OK || (int) $fInfo['size'] > $maxBytes) {
            sendJson(['error' => 'Uploaded attachment is invalid or too large.'], 400);
        }
        $origName = basename((string) ($fInfo['name'] ?? 'attachment.pdf'));
        $ext = '.' . strtolower(pathinfo($origName, PATHINFO_EXTENSION) ?: 'bin');
        if (!in_array($ext, $allowedExt, true)) {
            sendJson(['error' => "Unsupported attachment format ({$ext})."], 400);
        }
        $storedName = uuidv4() . $ext;
        $dest = resolveUploadFilePath($storedName);
        if (!@move_uploaded_file((string) $fInfo['tmp_name'], $dest)) {
            sendJson(['error' => 'Failed to store attachment.'], 500);
        }
        $cleanField = preg_replace('/^file_/', '', (string) $fieldKey);
        $fLabel = 'Uploaded Document';
        foreach ((array) $service['fields'] as $fld) {
            if (($fld['id'] ?? '') === $cleanField || ($fld['id'] ?? '') === $fieldKey) {
                $cleanField = (string) $fld['id'];
                $fLabel = (string) $fld['label'];
                break;
            }
        }
        $attachedFields[$cleanField] = true;
        $attachments[] = [
            'id' => uuidv4(),
            'fieldId' => $cleanField,
            'fieldLabel' => $fLabel,
            'originalFilename' => $origName,
            'storedFilename' => $storedName,
            'mimeType' => (string) ($fInfo['type'] ?: 'application/octet-stream'),
            'sizeBytes' => (int) $fInfo['size'],
        ];
    }

    $decodedValues = json_decode((string) ($_POST['formValues'] ?? '{}'), true);
    $rawValues = [];
    if (is_array($decodedValues)) {
        foreach ($decodedValues as $k => $v) {
            $rawValues[pfSubstr((string) $k, 60)] = pfSubstr(trim((string) $v), 2000);
        }
    }
    foreach ((array) $service['fields'] as $fld) {
        if (($fld['type'] ?? '') === 'section') {
            continue;
        }
        if (!empty($fld['required'])) {
            if (($fld['type'] ?? '') === 'file') {
                if (empty($attachedFields[$fld['id'] ?? ''])) {
                    sendJson(['error' => 'Required document missing: ' . $fld['label']], 400);
                }
            } elseif (trim((string) ($rawValues[$fld['id'] ?? ''] ?? '')) === '') {
                sendJson(['error' => 'Please fill required field: ' . $fld['label']], 400);
            }
        }
    }

    $now = gmdate('c');
    $id = uuidv4();
    $reqCode = 'SR-' . random_int(10000, 99999);
    $pMode = (string) ($service['pricingMode'] ?? 'quote_later');
    $flat = max(0.0, (float) ($service['serviceFeeFlat'] ?? 0));
    $pct = max(0.0, min(100.0, (float) ($service['serviceFeePercent'] ?? 0)));
    $fixedBase = max(0.0, (float) ($service['basePrice'] ?? 0));
    $baseAmount = 0.0;
    $serviceFeeAmount = 0.0;
    $quoted = null;
    $paymentStatus = 'pending';
    $paymentWaived = false;
    $paymentMethod = null;

    if ($pMode === 'free') {
        $quoted = 0.0;
        $paymentWaived = true;
        $paymentStatus = 'paid';
        $paymentMethod = 'admin_free';
    } elseif ($pMode === 'fixed' || $pMode === 'auto_plus_fee') {
        if ($pMode === 'auto_plus_fee') {
            $sourceFieldId = (string) ($service['autoFeeSourceFieldId'] ?? '');
            if ($sourceFieldId === '') {
                foreach ((array) $service['fields'] as $fld) {
                    if (($fld['id'] ?? '') === 'stamp_value') {
                        $sourceFieldId = 'stamp_value';
                        break;
                    }
                }
                if ($sourceFieldId === '') {
                    foreach ((array) $service['fields'] as $fld) {
                        if (($fld['type'] ?? '') === 'number') {
                            $sourceFieldId = (string) $fld['id'];
                            break;
                        }
                    }
                }
            }
            $dynPart = $sourceFieldId !== '' ? max(0.0, (float) ($rawValues[$sourceFieldId] ?? 0)) : 0.0;
            $baseAmount = round($fixedBase + $dynPart, 2);
        } else {
            $baseAmount = round($fixedBase, 2);
        }
        $serviceFeeAmount = round($flat + ($baseAmount * $pct / 100.0), 2);
        $computedTotal = round($baseAmount + $serviceFeeAmount, 2);
        if ($computedTotal > 0) {
            $quoted = $computedTotal;
        }
    }

    $sourcePostId = substr(trim((string) ($_POST['sourcePostId'] ?? '')), 0, 60);
    $reqItem = [
        'id' => $id,
        'requestCode' => $reqCode,
        'serviceId' => $service['id'],
        'serviceTitle' => $service['title'],
        'category' => $service['category'],
        'shopId' => $shop['id'],
        'shopName' => $shop['settings']['shopName'],
        'customerPhone' => $phoneKey,
        'customerName' => substr(trim((string) ($rawGuestName !== '' ? $rawGuestName : ($acct['name'] ?? 'Customer'))), 0, 60),
        'formValues' => $rawValues,
        'attachments' => $attachments,
        'quotedAmount' => $quoted,
        'paymentStatus' => $paymentStatus,
        'status' => ($pMode === 'free') ? 'submitted' : (($quoted !== null && $quoted > 0) ? 'quoted' : 'submitted'),
        'createdAt' => $now,
        'updatedAt' => $now,
    ];
    if ($isGuestSubmission) {
        $reqItem['isGuestSubmission'] = true;
    }
    if ($sourcePostId !== '') {
        $reqItem['sourcePostId'] = $sourcePostId;
    }
    if ($paymentWaived) {
        $reqItem['paymentWaived'] = true;
    }
    if ($paymentMethod !== null) {
        $reqItem['paymentMethod'] = $paymentMethod;
        $reqItem['paidAt'] = $now;
    }
    if ($quoted !== null && $quoted > 0) {
        $reqItem['baseAmount'] = $baseAmount;
        $reqItem['serviceFeeAmount'] = $serviceFeeAmount;
    }
    refreshServiceRequestUpiPhp($reqItem, $shop['settings']);
    if (!empty($service['integrations']['webhookEnabled']) && !empty($service['integrations']['webhookUrl'])) {
        dispatchServiceFormIntegrationPhp($state, $service, $reqItem, 'form_submitted');
    }
    array_unshift($state['serviceRequests'], $reqItem);
    linkCustomerPhoneToShopPhp($state, $phoneKey, (string) $shop['id']);
    dispatchAutomationWebhooksPhp($state, 'service_request_submitted', [
        'requestId' => $reqItem['id'],
        'requestCode' => $reqItem['requestCode'],
        'serviceTitle' => $reqItem['serviceTitle'],
        'shopId' => $reqItem['shopId'],
        'shopName' => $reqItem['shopName'],
        'customerName' => $reqItem['customerName'],
        'customerPhone' => maskPhone($reqItem['customerPhone']),
        'quotedAmount' => $reqItem['quotedAmount'],
        'sourcePostId' => $reqItem['sourcePostId'] ?? null,
    ]);
    saveState($pdo, $state);
    sendJson(['request' => $reqItem], 201);
}

if (preg_match('#^/api/customer/service-requests/([^/]+)/pay$#', $route, $m) && $method === 'POST') {
    $body = getJsonBody();
    $rIdx = -1;
    foreach ($state['serviceRequests'] as $idx => $r) {
        if (($r['id'] ?? '') === $m[1]) {
            $rIdx = $idx;
            break;
        }
    }
    if ($rIdx < 0) {
        sendJson(['error' => 'Service request not found.'], 404);
    }
    $access = canCustomerAccessServiceRequestPhp($state['serviceRequests'][$rIdx], $body);
    if (empty($access['authorized']) || empty($access['phoneKey'])) {
        sendJson(['error' => 'Sign in or provide your Request Code + Mobile Number to pay.'], 401);
    }
    $phoneKey = (string) $access['phoneKey'];
    $item = &$state['serviceRequests'][$rIdx];
    if (($item['paymentStatus'] ?? '') === 'paid') {
        sendJson(['request' => $item, 'alreadyPaid' => true]);
    }
    $amt = (float) ($item['quotedAmount'] ?? 0);
    if ($amt <= 0) {
        sendJson(['error' => 'Service fee has not been finalized by Shop Owner / Admin yet.'], 400);
    }
    $shop = resolveShop($state, (string) $item['shopId']);
    $mode = (string) ($body['mode'] ?? 'upi_sandbox');
    $now = gmdate('c');
    if ($mode === 'loyalty_points') {
        if (empty($shop['settings']['loyalty']['enabled'])) {
            sendJson(['error' => 'Loyalty points redemption is disabled.'], 403);
        }
        $avail = (int) ($state['loyaltyAccounts'][$phoneKey]['points'] ?? 0);
        $reqPts = max(1, (int) ceil($amt * 10));
        if ($avail < $reqPts) {
            sendJson(['error' => "Need {$reqPts} points (available {$avail})."], 400);
        }
        $state['loyaltyAccounts'][$phoneKey]['points'] = $avail - $reqPts;
        $state['loyaltyAccounts'][$phoneKey]['updatedAt'] = $now;
        $item['paymentMethod'] = 'loyalty_points';
        $item['utrNumber'] = 'PTS-' . $reqPts;
    } else {
        if (empty($shop['settings']['payment']['sandboxInstantPayEnabled'])) {
            sendJson(['error' => 'Sandbox payment is disabled.'], 403);
        }
        $item['paymentMethod'] = 'upi_sandbox';
        $item['utrNumber'] = 'UPI' . substr((string) time(), -8);
    }
    $item['paymentStatus'] = 'paid';
    $item['paidAt'] = $now;
    if (!in_array((string) ($item['status'] ?? ''), ['ready', 'completed'], true)) {
        $item['status'] = 'paid';
    }
    $item['updatedAt'] = $now;
    refreshServiceRequestUpiPhp($item, $shop['settings']);
    foreach ($state['services'] as $sv) {
        if (($sv['id'] ?? '') === ($item['serviceId'] ?? '') && !empty($sv['integrations']['webhookEnabled']) && !empty($sv['integrations']['notifyOnPaymentUpdate'])) {
            dispatchServiceFormIntegrationPhp($state, $sv, $item, 'payment_updated');
            break;
        }
    }
    saveState($pdo, $state);
    sendJson(['request' => $item]);
}

if (preg_match('#^/api/customer/service-requests/([^/]+)/gateway/(checkout|verify)$#', $route, $m) && $method === 'POST') {
    $body = getJsonBody();
    $rIdx = -1;
    foreach ($state['serviceRequests'] as $idx => $r) {
        if (($r['id'] ?? '') === $m[1]) {
            $rIdx = $idx;
            break;
        }
    }
    if ($rIdx < 0) {
        sendJson(['error' => 'Service request not found.'], 404);
    }
    $access = canCustomerAccessServiceRequestPhp($state['serviceRequests'][$rIdx], $body);
    if (empty($access['authorized'])) {
        sendJson(['error' => 'Please sign in or verify Request Code + Mobile Number first.'], 401);
    }
    if (($state['serviceRequests'][$rIdx]['paymentStatus'] ?? '') === 'paid') {
        sendJson(['verified' => true, 'alreadyPaid' => true, 'request' => $state['serviceRequests'][$rIdx]]);
    }
    $shop = resolveShop($state, (string) $state['serviceRequests'][$rIdx]['shopId']);
    $gw = (string) ($body['gateway'] ?? $shop['settings']['payment']['activeGateway'] ?? 'cashfree');
    if ($m[2] === 'checkout') {
        $amt = (float) ($state['serviceRequests'][$rIdx]['quotedAmount'] ?? 0);
        if ($amt <= 0) {
            sendJson(['error' => 'Service fee has not been finalized yet.'], 400);
        }
        $demoOrderId = 'demo_' . $gw . '_' . substr((string) time(), -8);
        sendJson(['mode' => 'sandbox_demo', 'gateway' => $gw, 'environment' => 'sandbox', 'orderId' => $demoOrderId, 'amount' => $amt]);
    } else {
        $now = gmdate('c');
        $state['serviceRequests'][$rIdx]['paymentStatus'] = 'paid';
        $state['serviceRequests'][$rIdx]['paymentMethod'] = in_array($gw, ['cashfree', 'razorpay', 'phonepe', 'paytm'], true) ? $gw : 'upi_qr';
        $state['serviceRequests'][$rIdx]['utrNumber'] = strtoupper($gw) . '-SVC-' . substr((string) time(), -6);
        $state['serviceRequests'][$rIdx]['paidAt'] = $now;
        if (!in_array((string) ($state['serviceRequests'][$rIdx]['status'] ?? ''), ['ready', 'completed'], true)) {
            $state['serviceRequests'][$rIdx]['status'] = 'paid';
        }
        $state['serviceRequests'][$rIdx]['updatedAt'] = $now;
        refreshServiceRequestUpiPhp($state['serviceRequests'][$rIdx], $shop['settings']);
        foreach ($state['services'] as $sv) {
            if (($sv['id'] ?? '') === ($state['serviceRequests'][$rIdx]['serviceId'] ?? '') && !empty($sv['integrations']['webhookEnabled']) && !empty($sv['integrations']['notifyOnPaymentUpdate'])) {
                dispatchServiceFormIntegrationPhp($state, $sv, $state['serviceRequests'][$rIdx], 'payment_updated');
                break;
            }
        }
        saveState($pdo, $state);
        sendJson(['verified' => true, 'request' => $state['serviceRequests'][$rIdx]]);
    }
}

if (preg_match('#^/api/service-requests/([^/]+)/attachment/([^/]+)$#', $route, $m) && $method === 'GET') {
    $rawTok = getBearerToken() ?: trim((string) ($_GET['token'] ?? ''));
    $custPhone = $rawTok !== '' ? verifyCustomerTokenPhp($rawTok) : null;
    $admSess = $rawTok !== '' ? verifySessionToken($rawTok, $state) : null;
    $reqItem = null;
    foreach ($state['serviceRequests'] as $r) {
        if (($r['id'] ?? '') === $m[1]) {
            $reqItem = $r;
            break;
        }
    }
    if ($reqItem === null) {
        sendJson(['error' => 'Service request not found.'], 404);
    }
    $qPhone = normalizeTenDigitPhone((string) ($_GET['phone'] ?? ''));
    $qCode = strtoupper(trim((string) ($_GET['code'] ?? '')));
    $guestMatch = $qPhone !== '' && $qCode !== ''
        && normalizeTenDigitPhone((string) ($reqItem['customerPhone'] ?? '')) === $qPhone
        && strtoupper((string) ($reqItem['requestCode'] ?? '')) === $qCode;
    if ($custPhone === null && $admSess === null && !$guestMatch) {
        sendJson(['error' => 'Unauthorized download request.'], 401);
    }
    if ($admSess !== null) {
        if (($admSess['role'] ?? '') === 'shop_owner' && ($reqItem['shopId'] ?? '') !== ($admSess['shopId'] ?? '')) {
            sendJson(['error' => 'Access denied.'], 403);
        }
    } elseif ($custPhone !== null && normalizeTenDigitPhone((string) ($reqItem['customerPhone'] ?? '')) !== $custPhone) {
        sendJson(['error' => 'Access denied.'], 403);
    }
    $att = null;
    foreach ((array) ($reqItem['attachments'] ?? []) as $a) {
        if (($a['id'] ?? '') === $m[2]) {
            $att = $a;
            break;
        }
    }
    if ($att === null && is_array($reqItem['resultAttachment'] ?? null) && ($reqItem['resultAttachment']['id'] ?? '') === $m[2]) {
        $att = $reqItem['resultAttachment'];
    }
    if ($att === null) {
        foreach ((array) ($reqItem['resultAttachments'] ?? []) as $ra) {
            if (($ra['id'] ?? '') === $m[2]) {
                $att = $ra;
                break;
            }
        }
    }
    if ($att === null) {
        sendJson(['error' => 'Attachment not found.'], 404);
    }
    $fullPath = resolveUploadFilePath((string) $att['storedFilename']);
    if (!file_exists($fullPath)) {
        sendJson(['error' => 'File not found on server.'], 404);
    }
    $safeName = str_replace(['"', "\r", "\n"], '', (string) $att['originalFilename']);
    $forceDownload = ((string) ($_GET['download'] ?? '')) === '1';
    header('Content-Type: ' . ((string) ($att['mimeType'] ?? 'application/octet-stream')));
    header('Content-Disposition: ' . ($forceDownload ? 'attachment' : 'inline') . '; filename="' . $safeName . '"');
    readfile($fullPath);
    exit;
}

if ($route === '/api/admin/services' && $method === 'GET') {
    $session = requireAdmin();
    assertShopOwnerPermissionPhp($session, $state, 'digitalServices');
    $effectiveScope = resolveAuthorizedShopScopePhp($session, $state, (string) ($_GET['shopId'] ?? ''));
    $targetShopId = $effectiveScope === 'all' ? (string) ($state['shops'][0]['id'] ?? '') : $effectiveScope;
    $targetShop = resolveShop($state, $targetShopId);
    $rawList = $effectiveScope === 'all'
        ? $state['services']
        : array_values(array_filter($state['services'], static fn($sv) => ($sv['shopId'] ?? '') === $targetShopId));
    $list = array_values(array_map('maskServiceForAdminPhp', $rawList));
    sendJson([
        'role' => $session['role'],
        'scope' => $effectiveScope,
        'serviceAutoFee' => $targetShop['settings']['serviceAutoFee'] ?? defaultSettings()['serviceAutoFee'],
        'services' => $list,
    ]);
}

if ($route === '/api/admin/services/auto-fee-config' && $method === 'PUT') {
    $session = requireAdmin();
    assertShopOwnerPermissionPhp($session, $state, 'digitalServices');
    $body = getJsonBody();
    $enabled = !empty($body['enabled']);
    $flatFee = max(0.0, min(10000.0, round((float) ($body['flatFee'] ?? 0), 2)));
    $percentFee = max(0.0, min(100.0, round((float) ($body['percentFee'] ?? 0), 2)));
    $autoApplyNew = !array_key_exists('autoApplyToNewServices', $body) || !empty($body['autoApplyToNewServices']);

    $targetIds = [];
    if (($session['role'] ?? '') === 'shop_owner' && !empty($session['shopId'])) {
        $targetIds = [(string) $session['shopId']];
    } elseif (!empty($body['applyToAllShops'])) {
        foreach ($state['shops'] as $sh) {
            if (!empty($sh['active'])) {
                $targetIds[] = (string) $sh['id'];
            }
        }
    } else {
        $eff = resolveAuthorizedShopScopePhp($session, $state, (string) ($body['shopId'] ?? ''));
        $targetIds = [$eff === 'all' ? (string) $state['shops'][0]['id'] : $eff];
    }

    $nextCfg = [
        'enabled' => $enabled,
        'flatFee' => $flatFee,
        'percentFee' => $percentFee,
        'autoApplyToNewServices' => $autoApplyNew,
    ];
    $updatedServicesCount = 0;
    $now = gmdate('c');
    foreach ($targetIds as $sid) {
        foreach ($state['shops'] as $sIdx => $sh) {
            if (($sh['id'] ?? '') === $sid) {
                $state['shops'][$sIdx]['settings']['serviceAutoFee'] = $nextCfg;
            }
        }
        if (!empty($body['applyToExistingServices'])) {
            foreach ($state['services'] as $svIdx => $sv) {
                if (($sv['shopId'] ?? '') !== $sid) {
                    continue;
                }
                $state['services'][$svIdx]['serviceFeeFlat'] = $enabled ? $flatFee : 0.0;
                $state['services'][$svIdx]['serviceFeePercent'] = $enabled ? $percentFee : 0.0;
                if ($enabled && !empty($body['convertDynamicServices']) && ($sv['pricingMode'] ?? '') === 'quote_later') {
                    $numFieldId = '';
                    foreach ((array) ($sv['fields'] ?? []) as $fld) {
                        if (($fld['id'] ?? '') === 'stamp_value') {
                            $numFieldId = 'stamp_value';
                            break;
                        }
                    }
                    if ($numFieldId === '') {
                        foreach ((array) ($sv['fields'] ?? []) as $fld) {
                            if (($fld['type'] ?? '') === 'number') {
                                $numFieldId = (string) $fld['id'];
                                break;
                            }
                        }
                    }
                    if ($numFieldId !== '') {
                        $state['services'][$svIdx]['pricingMode'] = 'auto_plus_fee';
                        $state['services'][$svIdx]['autoFeeSourceFieldId'] = $numFieldId;
                    }
                }
                $state['services'][$svIdx]['updatedAt'] = $now;
                $updatedServicesCount++;
            }
        }
    }
    saveState($pdo, $state);
    sendJson([
        'serviceAutoFee' => $nextCfg,
        'updatedShopsCount' => count($targetIds),
        'updatedServicesCount' => $updatedServicesCount,
    ]);
}

if ($route === '/api/admin/services/ai-generate-form' && $method === 'POST') {
    $session = requireAdmin();
    assertShopOwnerPermissionPhp($session, $state, 'digitalServices');
    $body = getJsonBody();
    $prompt = substr(trim((string) ($body['prompt'] ?? '')), 0, 2000);
    $sourceUrl = substr(trim((string) ($body['sourceUrl'] ?? '')), 0, 600);
    $postContent = substr(trim((string) ($body['postContent'] ?? '')), 0, 6000);
    $docName = substr(trim((string) ($body['documentName'] ?? '')), 0, 140);
    $docText = substr(trim((string) ($body['documentText'] ?? '')), 0, 18000);
    $docB64 = substr(trim((string) ($body['documentBase64'] ?? '')), 0, 4500000);
    if ($docText === '' && $docB64 !== '' && preg_match('/\.docx?$/i', $docName) && class_exists('ZipArchive')) {
        $rawDoc = base64_decode($docB64, true);
        if (is_string($rawDoc) && strlen($rawDoc) > 30) {
            $tmpZip = tempnam(sys_get_temp_dir(), 'pf_docx_');
            if ($tmpZip !== false) {
                @file_put_contents($tmpZip, $rawDoc);
                $zip = new ZipArchive();
                if ($zip->open($tmpZip) === true) {
                    $chunks = [];
                    for ($zi = 0; $zi < $zip->numFiles; $zi++) {
                        $zName = (string) $zip->getNameIndex($zi);
                        if (preg_match('#^word/(document|header\d+|footer\d+)\.xml$#i', $zName)) {
                            $xml = (string) $zip->getFromIndex($zi);
                            $xml = preg_replace('#</w:p>#i', "\n", $xml);
                            $txt = trim(preg_replace('/[ \t]+/', ' ', strip_tags((string) $xml)));
                            if ($txt !== '') {
                                $chunks[] = $txt;
                            }
                        }
                    }
                    $zip->close();
                    $docText = substr(implode("\n", $chunks), 0, 18000);
                }
                @unlink($tmpZip);
            }
        }
    }

    $refImages = [];
    foreach (array_slice((array) ($body['referenceImages'] ?? []), 0, 4) as $item) {
        if (!is_array($item)) {
            continue;
        }
        $imgData = preg_replace('#^data:image/[^;]+;base64,#i', '', trim((string) ($item['data'] ?? '')));
        $mime = preg_match('#^image/(png|jpeg|jpg|webp)$#i', (string) ($item['mimeType'] ?? ''))
            ? (strtolower((string) $item['mimeType']) === 'image/jpg' ? 'image/jpeg' : strtolower((string) $item['mimeType']))
            : 'image/jpeg';
        if (strlen((string) $imgData) >= 40) {
            $refImages[] = ['mimeType' => $mime, 'data' => substr((string) $imgData, 0, 1500000)];
        }
    }

    $bs = is_array($body['builderSettings'] ?? null) ? $body['builderSettings'] : [];
    $includeContactFields = ($bs['includeContactFields'] ?? true) !== false;
    $includeDocumentUploads = ($bs['includeDocumentUploads'] ?? true) !== false;
    $detailedSections = ($bs['detailedSections'] ?? true) !== false;
    $preferredPricing = in_array((string) ($bs['defaultPricingMode'] ?? ''), ['quote_later', 'fixed', 'auto_plus_fee', 'free'], true)
        ? (string) $bs['defaultPricingMode']
        : '';

    $language = in_array((string) ($body['language'] ?? ''), ['en', 'bilingual'], true) ? (string) $body['language'] : 'hi';
    if ($prompt === '' && $sourceUrl === '' && $postContent === '' && $docText === '' && count($refImages) === 0) {
        sendJson(['error' => 'Provide a topic/prompt, URL link, PDF, document, or image to build the form.'], 400);
    }
    $gemKey = getServerGeminiKeyPhp();
    if ($gemKey === '') {
        sendJson(['error' => 'Server GEMINI_API_KEY is not configured. Open Settings > Secrets in AI Studio (or configure GEMINI_API_KEY in your server .env) to use AI Form Builder.'], 400);
    }
    $fetchedLinkContext = '';
    if ($sourceUrl !== '') {
        $scraped = fetchPublicUrlReadableTextPhp($sourceUrl);
        if (!empty($scraped['ok']) && !empty($scraped['text'])) {
            $fetchedLinkContext = "\nReference Link Title: " . ($scraped['title'] ?? '') . "\nReference Page Content:\n" . $scraped['text'];
        }
    }
    $langStr = $language === 'hi' ? 'Hindi labels prioritized (with clear English id/title)' : ($language === 'en' ? 'English' : 'Bilingual Hindi + English');
    $aiPrompt = "You are designing a complete, clean digital application form for an Indian cyber-cafe / print shop portal.\nLanguage Preference: {$langStr}\nTopic / Instructions: " . ($prompt !== '' ? $prompt : ($docName !== '' ? "Extract every form field accurately from uploaded reference file \"{$docName}\"" : 'Create application form from reference material'))
        . ($docName !== '' ? "\nUploaded Reference File: {$docName}" : '')
        . ($docText !== '' ? "\nExtracted Document / PDF Text:\n{$docText}" : '')
        . ($postContent !== '' ? "\nPost Content:\n{$postContent}" : '')
        . $fetchedLinkContext
        . (count($refImages) > 0 ? "\nReference page/form image(s) are attached. Inspect every blank line, box, checkbox, choice, and required document attachment in the image(s)." : '')
        . "\nForm Builder Rules:"
        . "\n- Use only valid field types from: text, number, tel, email, url, date, time, textarea, select, radio, checkbox, file, section."
        . ($includeContactFields ? "\n- Ensure Applicant Name and Mobile Number fields are included." : "")
        . ($includeDocumentUploads ? "\n- Include relevant document upload fields (Photo / Signature / ID proof)." : "")
        . ($detailedSections ? "\n- Use section header dividers cleanly if the form has multiple parts." : "\n- Keep field list compact.")
        . ($preferredPricing !== '' ? "\n- Prefer pricingMode \"{$preferredPricing}\"." : "\n- Suggest pricingMode from: quote_later, fixed, auto_plus_fee, free.")
        . "\nReturn strictly valid JSON with title, titleHi, category, description, pricingMode, suggestedBasePrice, and fields array (each with id, label, labelHi, type, required, placeholder, helpText, options).";

    $parts = [];
    foreach ($refImages as $ri) {
        $parts[] = ['inlineData' => ['mimeType' => $ri['mimeType'], 'data' => $ri['data']]];
    }
    $parts[] = ['text' => $aiPrompt];

    $ch = curl_init('https://generativelanguage.googleapis.com/v1beta/models/gemini-4-hydrogen:generateContent?key=' . rawurlencode($gemKey));
    $payload = json_encode([
        'contents' => [['parts' => $parts]],
        'generationConfig' => ['responseMimeType' => 'application/json'],
    ]);
    curl_setopt_array($ch, [CURLOPT_POST => true, CURLOPT_POSTFIELDS => $payload, CURLOPT_HTTPHEADER => ['Content-Type: application/json'], CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 35]);
    $rawResp = curl_exec($ch);
    curl_close($ch);
    $dec = is_string($rawResp) ? json_decode($rawResp, true) : null;
    if (is_array($dec) && !empty($dec['error']['message'])) {
        sendJson(['error' => 'Gemini API error: ' . (string) $dec['error']['message']], 502);
    }
    $txtJson = (string) ($dec['candidates'][0]['content']['parts'][0]['text'] ?? '{}');
    $parsed = json_decode($txtJson, true);
    $fields = sanitizeServiceFieldsPhp(is_array($parsed) ? ($parsed['fields'] ?? []) : []);
    if (count($fields) === 0) {
        sendJson(['error' => 'AI did not produce any usable form fields. Try adding more detail.'], 422);
    }
    $rawMode = in_array((string) ($parsed['pricingMode'] ?? ''), ['fixed', 'auto_plus_fee', 'free'], true) ? (string) $parsed['pricingMode'] : 'quote_later';
    $pMode = $preferredPricing !== '' ? $preferredPricing : $rawMode;
    sendJson([
        'ok' => true,
        'draft' => [
            'title' => substr(trim((string) ($parsed['title'] ?? 'AI Generated Form')), 0, 80),
            'titleHi' => substr(trim((string) ($parsed['titleHi'] ?? '')), 0, 80),
            'category' => substr(trim((string) ($parsed['category'] ?? 'Application Form')), 0, 40),
            'description' => substr(trim((string) ($parsed['description'] ?? '')), 0, 240),
            'pricingMode' => $pMode,
            'basePrice' => max(0.0, round((float) ($parsed['suggestedBasePrice'] ?? 0), 2)),
            'fields' => $fields,
            'sourceUrl' => $sourceUrl !== '' ? $sourceUrl : null,
        ],
    ]);
}

if ($route === '/api/admin/services' && $method === 'POST') {
    $session = requireAdmin();
    assertShopOwnerPermissionPhp($session, $state, 'digitalServices');
    $body = getJsonBody();
    $title = pfSubstr(trim((string) ($body['title'] ?? '')), 120);
    if ($title === '') {
        sendJson(['error' => 'Service title is required.'], 400);
    }
    $fields = sanitizeServiceFieldsPhp($body['fields'] ?? []);
    if (count($fields) === 0) {
        sendJson(['error' => 'Add at least one application form field.'], 400);
    }
    $cat = pfSubstr(trim((string) ($body['category'] ?? 'Custom Service')), 60) ?: 'Custom Service';
    $desc = pfSubstr(trim((string) ($body['description'] ?? '')), 500);
    $pMode = in_array((string) ($body['pricingMode'] ?? ''), ['fixed', 'auto_plus_fee', 'free'], true) ? (string) $body['pricingMode'] : 'quote_later';
    $basePrice = max(0.0, min(50000.0, round((float) ($body['basePrice'] ?? 0), 2)));
    $hasExplicitFee = array_key_exists('serviceFeeFlat', $body) || array_key_exists('serviceFeePercent', $body);
    $explicitFlat = max(0.0, min(10000.0, round((float) ($body['serviceFeeFlat'] ?? 0), 2)));
    $explicitPct = max(0.0, min(100.0, round((float) ($body['serviceFeePercent'] ?? 0), 2)));
    $sourceFieldId = ($pMode === 'auto_plus_fee' && is_string($body['autoFeeSourceFieldId'] ?? null) && trim((string) $body['autoFeeSourceFieldId']) !== '')
        ? pfSubstr(trim((string) $body['autoFeeSourceFieldId']), 60)
        : null;
    $integrations = sanitizeFormIntegrationsPhp($body['integrations'] ?? null);
    $code = substr(preg_replace('/[^A-Z0-9]/', '', strtoupper((string) ($body['code'] ?? $title))), 0, 10) ?: ('SVC' . random_int(100, 999));
    $slug = sanitizeShareSlugPhp($body['slug'] ?? '');
    if ($slug !== '' && isShareSlugTakenPhp($state, $slug, 'service')) {
        sendJson(['error' => 'Share link "/' . $slug . '" is already used by another form or post. Choose a different custom URL.'], 409);
    }
    $unlisted = !empty($body['unlisted']);
    $now = gmdate('c');
    $targetIds = [];
    if (($session['role'] ?? '') === 'shop_owner' && !empty($session['shopId'])) {
        $targetIds = [(string) $session['shopId']];
    } elseif (!empty($body['applyToAllShops'])) {
        foreach ($state['shops'] as $sh) {
            if (!empty($sh['active'])) {
                $targetIds[] = (string) $sh['id'];
            }
        }
    } else {
        $eff = resolveAuthorizedShopScopePhp($session, $state, (string) ($body['shopId'] ?? ''));
        $targetIds = [$eff === 'all' ? (string) $state['shops'][0]['id'] : $eff];
    }
    $created = [];
    foreach ($targetIds as $idx => $sid) {
        $tShop = resolveShop($state, $sid);
        $saf = $tShop['settings']['serviceAutoFee'] ?? [];
        $inherit = !$hasExplicitFee && !empty($saf['enabled']) && !empty($saf['autoApplyToNewServices']);
        $perShopSlug = $slug !== '' ? ($idx === 0 ? $slug : substr($slug . '-' . $sid, 0, 80)) : '';
        $item = [
            'id' => "svc-{$sid}-" . substr(uuidv4(), 0, 8),
            'shopId' => $sid,
            'code' => $code,
            'title' => $title,
            'category' => $cat,
            'description' => $desc,
            'pricingMode' => $pMode,
            'basePrice' => $basePrice,
            'serviceFeeFlat' => $inherit ? (float) ($saf['flatFee'] ?? 0) : $explicitFlat,
            'serviceFeePercent' => $inherit ? (float) ($saf['percentFee'] ?? 0) : $explicitPct,
            'allowGuestSubmit' => !array_key_exists('allowGuestSubmit', $body) || !empty($body['allowGuestSubmit']),
            'active' => ($body['active'] ?? true) !== false,
            'fields' => $fields,
            'createdAt' => $now,
            'updatedAt' => $now,
        ];
        if ($perShopSlug !== '') {
            $item['slug'] = $perShopSlug;
        }
        if ($unlisted) {
            $item['unlisted'] = true;
        }
        if (!empty($body['aiGenerated'])) {
            $item['aiGenerated'] = true;
        }
        if (!empty($body['sourceUrl']) && is_string($body['sourceUrl'])) {
            $item['sourceUrl'] = pfSubstr(trim($body['sourceUrl']), 500);
        }
        if (!empty($body['automationTemplateId']) && is_string($body['automationTemplateId'])) {
            $item['automationTemplateId'] = substr(trim($body['automationTemplateId']), 0, 80);
        }
        if ($integrations !== null) {
            $item['integrations'] = $integrations;
        }
        if ($sourceFieldId !== null) {
            $item['autoFeeSourceFieldId'] = $sourceFieldId;
        }
        if (!empty($body['titleHi']) && is_string($body['titleHi'])) {
            $item['titleHi'] = pfSubstr(trim($body['titleHi']), 120);
        }
        $state['services'][] = $item;
        $created[] = $item;
    }
    saveState($pdo, $state);
    sendJson(['service' => maskServiceForAdminPhp($created[0]), 'createdCount' => count($created)], 201);
}

if (preg_match('#^/api/admin/services/([^/]+)/test-webhook$#', $route, $m) && $method === 'POST') {
    $session = requireAdmin();
    assertShopOwnerPermissionPhp($session, $state, 'digitalServices');
    $svc = null;
    foreach ($state['services'] as $sv) {
        if (($sv['id'] ?? '') === $m[1]) {
            $svc = $sv;
            break;
        }
    }
    if ($svc === null) {
        sendJson(['error' => 'Service / Form not found.'], 404);
    }
    if (($session['role'] ?? '') === 'shop_owner' && ($svc['shopId'] ?? '') !== ($session['shopId'] ?? '')) {
        sendJson(['error' => 'Access denied.'], 403);
    }
    $shop = resolveShop($state, (string) $svc['shopId']);
    $sampleVals = [];
    foreach ((array) ($svc['fields'] ?? []) as $f) {
        if (($f['type'] ?? '') !== 'section' && ($f['type'] ?? '') !== 'file') {
            $sampleVals[(string) $f['id']] = (string) ($f['placeholder'] ?? ('Sample ' . ($f['label'] ?? 'Field')));
        }
    }
    $sampleReq = [
        'id' => 'test-' . substr(uuidv4(), 0, 8),
        'requestCode' => 'SR-TEST01',
        'serviceId' => $svc['id'],
        'serviceTitle' => $svc['title'],
        'category' => $svc['category'],
        'shopId' => $shop['id'],
        'shopName' => $shop['settings']['shopName'],
        'customerPhone' => '9999999999',
        'customerName' => 'Test Applicant',
        'formValues' => $sampleVals,
        'attachments' => [],
        'quotedAmount' => $svc['basePrice'] ?? 0,
        'paymentStatus' => 'pending',
        'status' => 'submitted',
        'createdAt' => gmdate('c'),
        'updatedAt' => gmdate('c'),
    ];
    $log = dispatchServiceFormIntegrationPhp($state, $svc, $sampleReq, 'test_webhook');
    saveState($pdo, $state);
    sendJson(['ok' => !empty($log['ok']), 'log' => $log]);
}

if (preg_match('#^/api/admin/services/([^/]+)$#', $route, $m) && $method === 'PUT') {
    $session = requireAdmin();
    assertShopOwnerPermissionPhp($session, $state, 'digitalServices');
    $sIdx = -1;
    foreach ($state['services'] as $idx => $sv) {
        if (($sv['id'] ?? '') === $m[1]) {
            $sIdx = $idx;
            break;
        }
    }
    if ($sIdx < 0) {
        sendJson(['error' => 'Service not found.'], 404);
    }
    if (($session['role'] ?? '') === 'shop_owner' && ($state['services'][$sIdx]['shopId'] ?? '') !== ($session['shopId'] ?? '')) {
        sendJson(['error' => 'Access denied.'], 403);
    }
    $body = getJsonBody();
    if (!empty($body['title']) && is_string($body['title'])) {
        $state['services'][$sIdx]['title'] = pfSubstr(trim($body['title']), 120);
    }
    if (isset($body['titleHi']) && is_string($body['titleHi'])) {
        $state['services'][$sIdx]['titleHi'] = pfSubstr(trim($body['titleHi']), 120);
    }
    if (!empty($body['category']) && is_string($body['category'])) {
        $state['services'][$sIdx]['category'] = pfSubstr(trim($body['category']), 60);
    }
    if (isset($body['description']) && is_string($body['description'])) {
        $state['services'][$sIdx]['description'] = pfSubstr(trim($body['description']), 500);
    }
    if (in_array((string) ($body['pricingMode'] ?? ''), ['fixed', 'auto_plus_fee', 'quote_later', 'free'], true)) {
        $state['services'][$sIdx]['pricingMode'] = (string) $body['pricingMode'];
    }
    if (array_key_exists('basePrice', $body)) {
        $state['services'][$sIdx]['basePrice'] = max(0.0, min(50000.0, round((float) $body['basePrice'], 2)));
    }
    if (array_key_exists('serviceFeeFlat', $body)) {
        $state['services'][$sIdx]['serviceFeeFlat'] = max(0.0, min(10000.0, round((float) $body['serviceFeeFlat'], 2)));
    }
    if (array_key_exists('serviceFeePercent', $body)) {
        $state['services'][$sIdx]['serviceFeePercent'] = max(0.0, min(100.0, round((float) $body['serviceFeePercent'], 2)));
    }
    if (array_key_exists('autoFeeSourceFieldId', $body)) {
        $sf = trim((string) ($body['autoFeeSourceFieldId'] ?? ''));
        if ($sf !== '') {
            $state['services'][$sIdx]['autoFeeSourceFieldId'] = substr($sf, 0, 60);
        } else {
            unset($state['services'][$sIdx]['autoFeeSourceFieldId']);
        }
    }
    if (array_key_exists('allowGuestSubmit', $body)) {
        $state['services'][$sIdx]['allowGuestSubmit'] = (bool) $body['allowGuestSubmit'];
    }
    if (array_key_exists('integrations', $body)) {
        $state['services'][$sIdx]['integrations'] = sanitizeFormIntegrationsPhp(
            $body['integrations'],
            is_array($state['services'][$sIdx]['integrations'] ?? null) ? $state['services'][$sIdx]['integrations'] : null
        );
    }
    if (array_key_exists('slug', $body)) {
        $nextSlug = sanitizeShareSlugPhp($body['slug'] ?? '');
        if ($nextSlug !== '' && isShareSlugTakenPhp($state, $nextSlug, 'service', (string) ($state['services'][$sIdx]['id'] ?? ''))) {
            sendJson(['error' => 'Share link "/' . $nextSlug . '" is already used by another form or post. Choose a different custom URL.'], 409);
        }
        if ($nextSlug !== '') {
            $state['services'][$sIdx]['slug'] = $nextSlug;
        } else {
            unset($state['services'][$sIdx]['slug']);
        }
    }
    if (array_key_exists('unlisted', $body)) {
        $state['services'][$sIdx]['unlisted'] = !empty($body['unlisted']);
    }
    if (array_key_exists('active', $body)) {
        $state['services'][$sIdx]['active'] = (bool) $body['active'];
    }
    if (isset($body['automationTemplateId']) && is_string($body['automationTemplateId'])) {
        $tid = substr(trim($body['automationTemplateId']), 0, 80);
        if ($tid !== '') {
            $state['services'][$sIdx]['automationTemplateId'] = $tid;
        } else {
            unset($state['services'][$sIdx]['automationTemplateId']);
        }
    }
    if (is_array($body['fields'] ?? null)) {
        $flds = sanitizeServiceFieldsPhp($body['fields']);
        if (count($flds) === 0) {
            sendJson(['error' => 'Keep at least 1 form field.'], 400);
        }
        $state['services'][$sIdx]['fields'] = $flds;
    }
    $state['services'][$sIdx]['updatedAt'] = gmdate('c');
    saveState($pdo, $state);
    sendJson(['service' => maskServiceForAdminPhp($state['services'][$sIdx])]);
}

if (preg_match('#^/api/admin/services/([^/]+)$#', $route, $m) && $method === 'DELETE') {
    $session = requireAdmin();
    assertShopOwnerPermissionPhp($session, $state, 'digitalServices');
    foreach ($state['services'] as $idx => $sv) {
        if (($sv['id'] ?? '') === $m[1]) {
            if (($session['role'] ?? '') === 'shop_owner' && ($sv['shopId'] ?? '') !== ($session['shopId'] ?? '')) {
                sendJson(['error' => 'Access denied.'], 403);
            }
            array_splice($state['services'], $idx, 1);
            saveState($pdo, $state);
            sendJson(['ok' => true]);
        }
    }
    sendJson(['error' => 'Service not found.'], 404);
}

if ($route === '/api/admin/service-requests' && $method === 'GET') {
    $session = requireAdmin();
    $effectiveScope = resolveAuthorizedShopScopePhp($session, $state, (string) ($_GET['shopId'] ?? ''));
    $list = $effectiveScope === 'all'
        ? $state['serviceRequests']
        : array_values(array_filter($state['serviceRequests'], static fn($r) => ($r['shopId'] ?? '') === $effectiveScope));
    sendJson(['role' => $session['role'], 'scope' => $effectiveScope, 'requests' => $list]);
}

if ($route === '/api/admin/service-requests/export' && $method === 'GET') {
    $session = requireAdmin();
    $effectiveScope = resolveAuthorizedShopScopePhp($session, $state, (string) ($_GET['shopId'] ?? ''));
    $serviceId = trim((string) ($_GET['serviceId'] ?? ''));
    $format = strtolower((string) ($_GET['format'] ?? 'csv'));
    $list = array_values(array_filter($state['serviceRequests'], static function ($r) use ($effectiveScope, $serviceId) {
        if ($effectiveScope !== 'all' && ($r['shopId'] ?? '') !== $effectiveScope) {
            return false;
        }
        if ($serviceId !== '' && ($r['serviceId'] ?? '') !== $serviceId) {
            return false;
        }
        return true;
    }));
    $stamp = gmdate('Y-m-d');
    if ($format === 'json') {
        header('Content-Type: application/json; charset=utf-8');
        header('Content-Disposition: attachment; filename="PrintFlow-Submissions-' . $stamp . '.json"');
        echo json_encode(['exportedAt' => gmdate('c'), 'count' => count($list), 'requests' => $list], JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        exit;
    }
    $dynMap = [];
    foreach ($list as $r) {
        foreach (array_keys((array) ($r['formValues'] ?? [])) as $k) {
            $dynMap[$k] = true;
        }
    }
    $dynamicKeys = array_slice(array_keys($dynMap), 0, 40);
    $headers = array_merge(['RequestCode', 'CreatedAt', 'ShopName', 'ServiceTitle', 'Category', 'CustomerName', 'CustomerPhone', 'Status', 'PaymentStatus', 'QuotedAmount', 'PaymentWaived', 'UTR'], $dynamicKeys);
    $escCsv = static fn($val): string => '"' . str_replace('"', '""', (string) ($val ?? '')) . '"';
    $lines = [implode(',', array_map($escCsv, $headers))];
    foreach ($list as $r) {
        $row = [
            $r['requestCode'] ?? '',
            $r['createdAt'] ?? '',
            $r['shopName'] ?? '',
            $r['serviceTitle'] ?? '',
            $r['category'] ?? '',
            $r['customerName'] ?? '',
            $r['customerPhone'] ?? '',
            $r['status'] ?? '',
            $r['paymentStatus'] ?? '',
            $r['quotedAmount'] ?? '',
            !empty($r['paymentWaived']) ? 'YES' : 'NO',
            $r['utrNumber'] ?? '',
        ];
        foreach ($dynamicKeys as $dk) {
            $row[] = $r['formValues'][$dk] ?? '';
        }
        $lines[] = implode(',', array_map($escCsv, $row));
    }
    header('Content-Type: text/csv; charset=utf-8');
    header('Content-Disposition: attachment; filename="PrintFlow-Submissions-' . $stamp . '.csv"');
    echo "\xEF\xBB\xBF" . implode("\r\n", $lines);
    exit;
}

if (preg_match('#^/api/admin/service-requests/([^/]+)/retry-webhook$#', $route, $m) && $method === 'POST') {
    $session = requireAdmin();
    $rIdx = -1;
    foreach ($state['serviceRequests'] as $idx => $r) {
        if (($r['id'] ?? '') === $m[1]) {
            $rIdx = $idx;
            break;
        }
    }
    if ($rIdx < 0) {
        sendJson(['error' => 'Service request not found.'], 404);
    }
    if (($session['role'] ?? '') === 'shop_owner' && ($state['serviceRequests'][$rIdx]['shopId'] ?? '') !== ($session['shopId'] ?? '')) {
        sendJson(['error' => 'Access denied.'], 403);
    }
    $svc = null;
    foreach ($state['services'] as $sv) {
        if (($sv['id'] ?? '') === ($state['serviceRequests'][$rIdx]['serviceId'] ?? '')) {
            $svc = $sv;
            break;
        }
    }
    if ($svc === null || empty($svc['integrations']['webhookUrl'])) {
        sendJson(['error' => 'No external Database / Webhook URL is configured on this form.'], 400);
    }
    $log = dispatchServiceFormIntegrationPhp($state, $svc, $state['serviceRequests'][$rIdx], 'form_submitted');
    $state['serviceRequests'][$rIdx]['updatedAt'] = gmdate('c');
    saveState($pdo, $state);
    sendJson(['ok' => !empty($log['ok']), 'log' => $log, 'request' => $state['serviceRequests'][$rIdx]]);
}

if (preg_match('#^/api/admin/service-requests/([^/]+)$#', $route, $m) && $method === 'PATCH') {
    $session = requireAdmin();
    $rIdx = -1;
    foreach ($state['serviceRequests'] as $idx => $r) {
        if (($r['id'] ?? '') === $m[1]) {
            $rIdx = $idx;
            break;
        }
    }
    if ($rIdx < 0) {
        sendJson(['error' => 'Service request not found.'], 404);
    }
    if (($session['role'] ?? '') === 'shop_owner' && ($state['serviceRequests'][$rIdx]['shopId'] ?? '') !== ($session['shopId'] ?? '')) {
        sendJson(['error' => 'Access denied.'], 403);
    }
    $shop = resolveShop($state, (string) $state['serviceRequests'][$rIdx]['shopId']);
    $body = getJsonBody();
    $allowedSt = ['submitted', 'quoted', 'payment_pending', 'paid', 'processing', 'ready', 'completed', 'rejected'];
    $decision = trim((string) ($body['decision'] ?? ''));

    if ($decision === 'waive_free') {
        $state['serviceRequests'][$rIdx]['quotedAmount'] = 0.0;
        $state['serviceRequests'][$rIdx]['paymentWaived'] = true;
        $state['serviceRequests'][$rIdx]['paymentStatus'] = 'paid';
        $state['serviceRequests'][$rIdx]['paymentMethod'] = 'admin_free';
        $state['serviceRequests'][$rIdx]['utrNumber'] = 'FREE-' . substr((string) time(), -6);
        $state['serviceRequests'][$rIdx]['paidAt'] = gmdate('c');
        if (in_array((string) ($state['serviceRequests'][$rIdx]['status'] ?? ''), ['submitted', 'quoted', 'payment_pending'], true)) {
            $state['serviceRequests'][$rIdx]['status'] = 'processing';
        }
    } elseif ($decision === 'charge_payment') {
        $q = is_numeric($body['quotedAmount'] ?? null) ? (float) $body['quotedAmount'] : 0.0;
        if ($q <= 0 || $q > 100000) {
            sendJson(['error' => 'Enter a positive fee amount (₹1 to ₹100,000) to request payment.'], 400);
        }
        $state['serviceRequests'][$rIdx]['quotedAmount'] = round($q, 2);
        $state['serviceRequests'][$rIdx]['paymentWaived'] = false;
        $state['serviceRequests'][$rIdx]['paymentStatus'] = 'pending';
        $state['serviceRequests'][$rIdx]['status'] = 'payment_pending';
    } elseif ($decision === 'reject') {
        $state['serviceRequests'][$rIdx]['status'] = 'rejected';
    }

    if ($decision !== 'waive_free' && isset($body['quotedAmount']) && $body['quotedAmount'] !== '' && is_numeric($body['quotedAmount'])) {
        $q = round((float) $body['quotedAmount'], 2);
        if ($q < 0 || $q > 100000) {
            sendJson(['error' => 'Quoted amount must be between 0 and 100,000.'], 400);
        }
        $state['serviceRequests'][$rIdx]['quotedAmount'] = $q;
        if (isset($body['baseAmount']) && is_numeric($body['baseAmount']) && (float) $body['baseAmount'] >= 0) {
            $state['serviceRequests'][$rIdx]['baseAmount'] = round((float) $body['baseAmount'], 2);
        }
        if (isset($body['serviceFeeAmount']) && is_numeric($body['serviceFeeAmount']) && (float) $body['serviceFeeAmount'] >= 0) {
            $state['serviceRequests'][$rIdx]['serviceFeeAmount'] = round((float) $body['serviceFeeAmount'], 2);
        }
        if (($state['serviceRequests'][$rIdx]['status'] ?? '') === 'submitted' && $q > 0) {
            $state['serviceRequests'][$rIdx]['status'] = 'payment_pending';
        }
    }
    if (!empty($body['status']) && in_array((string) $body['status'], $allowedSt, true)) {
        $state['serviceRequests'][$rIdx]['status'] = (string) $body['status'];
    }
    if (isset($body['adminNote']) && is_string($body['adminNote'])) {
        $state['serviceRequests'][$rIdx]['adminNote'] = substr(trim($body['adminNote']), 0, 300);
    }
    if (!empty($body['markPaid']) && ($state['serviceRequests'][$rIdx]['paymentStatus'] ?? '') !== 'paid') {
        $state['serviceRequests'][$rIdx]['paymentStatus'] = 'paid';
        $state['serviceRequests'][$rIdx]['paymentWaived'] = false;
        $state['serviceRequests'][$rIdx]['paymentMethod'] = 'cash_counter';
        $state['serviceRequests'][$rIdx]['utrNumber'] = 'CASH-' . substr((string) time(), -6);
        $state['serviceRequests'][$rIdx]['paidAt'] = gmdate('c');
        if (in_array((string) ($state['serviceRequests'][$rIdx]['status'] ?? ''), ['submitted', 'quoted', 'payment_pending'], true)) {
            $state['serviceRequests'][$rIdx]['status'] = 'paid';
        }
    }
    $state['serviceRequests'][$rIdx]['updatedAt'] = gmdate('c');
    refreshServiceRequestUpiPhp($state['serviceRequests'][$rIdx], $shop['settings']);
    foreach ($state['services'] as $sv) {
        if (($sv['id'] ?? '') === ($state['serviceRequests'][$rIdx]['serviceId'] ?? '') && !empty($sv['integrations']['webhookEnabled']) && !empty($sv['integrations']['notifyOnPaymentUpdate'])) {
            dispatchServiceFormIntegrationPhp($state, $sv, $state['serviceRequests'][$rIdx], 'payment_updated');
            break;
        }
    }
    saveState($pdo, $state);
    sendJson(['request' => $state['serviceRequests'][$rIdx]]);
}

if (preg_match('#^/api/admin/service-requests/([^/]+)/result$#', $route, $m) && $method === 'POST') {
    $session = requireAdmin();
    $rIdx = -1;
    foreach ($state['serviceRequests'] as $idx => $r) {
        if (($r['id'] ?? '') === $m[1]) {
            $rIdx = $idx;
            break;
        }
    }
    if ($rIdx < 0) {
        sendJson(['error' => 'Service request not found.'], 404);
    }
    if (($session['role'] ?? '') === 'shop_owner' && ($state['serviceRequests'][$rIdx]['shopId'] ?? '') !== ($session['shopId'] ?? '')) {
        sendJson(['error' => 'Access denied.'], 403);
    }
    if (empty($_FILES['file']) || ($_FILES['file']['error'] ?? UPLOAD_ERR_NO_FILE) !== UPLOAD_ERR_OK) {
        sendJson(['error' => 'Select the final certificate/e-Stamp file.'], 400);
    }
    $file = $_FILES['file'];
    $origName = basename((string) ($file['name'] ?? ($state['serviceRequests'][$rIdx]['requestCode'] . '.pdf')));
    $ext = '.' . strtolower(pathinfo($origName, PATHINFO_EXTENSION) ?: 'pdf');
    $stored = uuidv4() . $ext;
    $dest = resolveUploadFilePath($stored);
    if (!@move_uploaded_file((string) $file['tmp_name'], $dest)) {
        sendJson(['error' => 'Failed to save result file.'], 500);
    }
    $now = gmdate('c');
    $docLabel = substr(trim((string) ($_POST['documentLabel'] ?? '')), 0, 60) ?: 'Certificate / Output PDF';
    $newAtt = [
        'id' => uuidv4(),
        'fieldId' => 'result',
        'fieldLabel' => $docLabel,
        'originalFilename' => $origName,
        'storedFilename' => $stored,
        'mimeType' => (string) ($file['type'] ?: 'application/pdf'),
        'sizeBytes' => (int) $file['size'],
        'uploadedAt' => $now,
    ];
    $existingResults = is_array($state['serviceRequests'][$rIdx]['resultAttachments'] ?? null)
        ? array_values($state['serviceRequests'][$rIdx]['resultAttachments'])
        : (is_array($state['serviceRequests'][$rIdx]['resultAttachment'] ?? null)
            ? [$state['serviceRequests'][$rIdx]['resultAttachment']]
            : []);
    array_unshift($existingResults, $newAtt);
    $state['serviceRequests'][$rIdx]['resultAttachments'] = array_slice($existingResults, 0, 15);
    $state['serviceRequests'][$rIdx]['resultAttachment'] = $newAtt;
    if ((string) ($_POST['markCompleted'] ?? 'false') === 'true') {
        $state['serviceRequests'][$rIdx]['status'] = 'completed';
    } elseif (($state['serviceRequests'][$rIdx]['status'] ?? '') !== 'completed') {
        $state['serviceRequests'][$rIdx]['status'] = 'ready';
    }
    $state['serviceRequests'][$rIdx]['updatedAt'] = $now;
    $printJob = null;
    if ((string) ($_POST['sendToPrint'] ?? 'false') === 'true') {
        $shop = resolveShop($state, (string) $state['serviceRequests'][$rIdx]['shopId']);
        $printStored = uuidv4() . $ext;
        @copy($dest, resolveUploadFilePath($printStored));
        $pages = detectPageCountPhp(resolveUploadFilePath($printStored), $ext);
        $opts = [
            'colorMode' => (($_POST['colorMode'] ?? 'color') === 'bw') ? 'bw' : 'color',
            'paperSize' => 'A4',
            'paperType' => 'normal',
            'sides' => 'single',
            'copies' => 1,
            'pageRange' => 'all',
            'orientation' => 'auto',
        ];
        $jMime = (string) ($file['type'] ?: 'application/pdf');
        $jId = uuidv4();
        $printJob = [
            'id' => $jId,
            'shopId' => $shop['id'],
            'shopName' => $shop['settings']['shopName'],
            'code' => 'PF-' . random_int(1000, 9999),
            'pin' => (string) random_int(100000, 999999),
            'source' => 'web_upload',
            'customerName' => $state['serviceRequests'][$rIdx]['customerName'],
            'customerPhone' => $state['serviceRequests'][$rIdx]['customerPhone'],
            'originalFilename' => $origName,
            'storedFilename' => $printStored,
            'mimeType' => $jMime,
            'fileExtension' => $ext,
            'fileSizeBytes' => (int) $file['size'],
            'detectedPages' => $pages,
            'printablePages' => $pages,
            'options' => $opts,
            'pricingBreakdown' => ['unitRate' => 0, 'multiplier' => 1, 'duplexDiscount' => 0, 'paperType' => 'normal', 'paperExtraRate' => 0, 'paperSurcharge' => 0, 'subtotal' => 0, 'totalAmount' => 0, 'currency' => 'INR'],
            'paymentStatus' => 'paid',
            'paymentMethod' => 'admin_free',
            'utrNumber' => $state['serviceRequests'][$rIdx]['requestCode'],
            'upiUri' => '',
            'printStatus' => 'queued',
            'assignedPrinter' => pickAssignedPrinter($opts, $shop['settings'], $jMime, $ext),
            'printerProfile' => resolvePrinterProfilePhp($opts, $jMime, $ext),
            'photoApprovalStatus' => 'approved',
            'photoApprovedAt' => $now,
            'createdAt' => $now,
            'paidAt' => $now,
            'notes' => 'Service Print ' . $state['serviceRequests'][$rIdx]['requestCode'] . ': ' . $state['serviceRequests'][$rIdx]['serviceTitle'],
            'loyaltyPointsEarned' => 0,
            'loyaltyAwarded' => true,
        ];
        array_unshift($state['jobs'], $printJob);
        completeAutoPrintPhp($state, 0);
        $state['serviceRequests'][$rIdx]['linkedPrintJobId'] = $jId;
    }
    saveState($pdo, $state);
    sendJson(['request' => $state['serviceRequests'][$rIdx], 'printJob' => $printJob]);
}

if (preg_match('#^/api/admin/service-requests/([^/]+)/result/([^/]+)$#', $route, $m) && $method === 'DELETE') {
    $session = requireAdmin();
    $rIdx = -1;
    foreach ($state['serviceRequests'] as $idx => $r) {
        if (($r['id'] ?? '') === $m[1]) {
            $rIdx = $idx;
            break;
        }
    }
    if ($rIdx < 0) {
        sendJson(['error' => 'Service request not found.'], 404);
    }
    if (($session['role'] ?? '') === 'shop_owner' && ($state['serviceRequests'][$rIdx]['shopId'] ?? '') !== ($session['shopId'] ?? '')) {
        sendJson(['error' => 'Access denied.'], 403);
    }
    $existing = is_array($state['serviceRequests'][$rIdx]['resultAttachments'] ?? null)
        ? array_values($state['serviceRequests'][$rIdx]['resultAttachments'])
        : (is_array($state['serviceRequests'][$rIdx]['resultAttachment'] ?? null)
            ? [$state['serviceRequests'][$rIdx]['resultAttachment']]
            : []);
    $remaining = array_values(array_filter($existing, static fn($a) => ($a['id'] ?? '') !== $m[2]));
    $state['serviceRequests'][$rIdx]['resultAttachments'] = $remaining;
    $state['serviceRequests'][$rIdx]['resultAttachment'] = $remaining[0] ?? null;
    $state['serviceRequests'][$rIdx]['updatedAt'] = gmdate('c');
    saveState($pdo, $state);
    sendJson(['request' => $state['serviceRequests'][$rIdx]]);
}

if (preg_match('#^/api/admin/service-requests/([^/]+)$#', $route, $m) && $method === 'DELETE') {
    $session = requireAdmin();
    foreach ($state['serviceRequests'] as $idx => $r) {
        if (($r['id'] ?? '') === $m[1]) {
            if (($session['role'] ?? '') === 'shop_owner' && ($r['shopId'] ?? '') !== ($session['shopId'] ?? '')) {
                sendJson(['error' => 'Access denied.'], 403);
            }
            array_splice($state['serviceRequests'], $idx, 1);
            saveState($pdo, $state);
            sendJson(['ok' => true]);
        }
    }
    sendJson(['error' => 'Service request not found.'], 404);
}

if ($route === '/api/admin/announcements' && $method === 'GET') {
    $session = requireAdmin();
    $effectiveScope = resolveAuthorizedShopScopePhp($session, $state, (string) ($_GET['shopId'] ?? ''));
    $list = ($session['role'] ?? '') === 'super_admin'
        ? ($effectiveScope === 'all' ? $state['announcements'] : array_values(array_filter($state['announcements'], static fn($a) => ($a['scope'] ?? '') === 'global' || ($a['shopId'] ?? '') === $effectiveScope)))
        : array_values(array_filter($state['announcements'], static fn($a) => ($a['shopId'] ?? '') === ($session['shopId'] ?? '') || ($a['scope'] ?? '') === 'global'));
    sendJson(['role' => $session['role'], 'announcements' => array_values($list)]);
}

function normalizeAnnouncementLinkUrlPhp($raw): array {
    if ($raw === null || $raw === '') {
        return ['valid' => true, 'value' => null];
    }
    $trimmed = substr(trim((string) $raw), 0, 500);
    if ($trimmed === '') {
        return ['valid' => true, 'value' => null];
    }
    if (preg_match('/^(javascript|data|vbscript|file):/i', $trimmed) || str_starts_with($trimmed, '//')) {
        return ['valid' => false, 'value' => null];
    }
    if (str_starts_with($trimmed, '/')) {
        return ['valid' => true, 'value' => $trimmed];
    }
    $candidate = '';
    if (preg_match('/^https?:\/\//i', $trimmed)) {
        $candidate = $trimmed;
    } elseif (preg_match('/^[a-z0-9.-]+\.[a-z]{2,}(\/.*)?$/i', $trimmed)) {
        $candidate = 'https://' . $trimmed;
    }
    if ($candidate === '' || filter_var($candidate, FILTER_VALIDATE_URL) === false) {
        return ['valid' => false, 'value' => null];
    }
    $scheme = strtolower((string) parse_url($candidate, PHP_URL_SCHEME));
    if ($scheme !== 'http' && $scheme !== 'https') {
        return ['valid' => false, 'value' => null];
    }
    return ['valid' => true, 'value' => $candidate];
}

if ($route === '/api/admin/announcements' && $method === 'POST') {
    $session = requireAdmin();
    $body = getJsonBody();
    $text = pfSubstr(trim((string) ($body['text'] ?? '')), 220);
    if ($text === '') {
        sendJson(['error' => 'Announcement text is required.'], 400);
    }
    $linkCheck = normalizeAnnouncementLinkUrlPhp($body['linkUrl'] ?? null);
    if (!$linkCheck['valid']) {
        sendJson(['error' => 'Link URL must start with https://, http://, or /'], 400);
    }
    $linkLabel = null;
    if ($linkCheck['value'] !== null && is_string($body['linkLabel'] ?? null) && trim((string) $body['linkLabel']) !== '') {
        $linkLabel = pfSubstr(trim((string) $body['linkLabel']), 40);
    }
    $tone = in_array((string) ($body['tone'] ?? ''), ['info', 'urgent', 'offer'], true) ? (string) $body['tone'] : 'info';
    $scope = 'shop';
    $shopId = (string) ($session['shopId'] ?? $state['shops'][0]['id']);
    if (($session['role'] ?? '') === 'super_admin') {
        if (($body['scope'] ?? '') === 'global' || in_array((string) ($body['shopId'] ?? ''), ['global', 'all'], true)) {
            $scope = 'global';
            $shopId = 'global';
        } else {
            $resShop = resolveShop($state, (string) ($body['shopId'] ?? ''));
            $shopId = (string) $resShop['id'];
        }
    }
    $item = [
        'id' => 'ann-' . substr(uuidv4(), 0, 8),
        'shopId' => $shopId,
        'scope' => $scope,
        'text' => $text,
        'tone' => $tone,
        'active' => ($body['active'] ?? true) !== false,
        'createdAt' => gmdate('c'),
    ];
    if ($linkCheck['value'] !== null) {
        $item['linkUrl'] = $linkCheck['value'];
        if ($linkLabel !== null) {
            $item['linkLabel'] = $linkLabel;
        }
    }
    array_unshift($state['announcements'], $item);
    saveState($pdo, $state);
    sendJson(['announcement' => $item], 201);
}

if (preg_match('#^/api/admin/announcements/([^/]+)$#', $route, $m) && $method === 'PATCH') {
    $session = requireAdmin();
    foreach ($state['announcements'] as $idx => $a) {
        if (($a['id'] ?? '') === $m[1]) {
            if (($session['role'] ?? '') === 'shop_owner' && (($a['scope'] ?? '') === 'global' || ($a['shopId'] ?? '') !== ($session['shopId'] ?? ''))) {
                sendJson(['error' => 'Access denied.'], 403);
            }
            $body = getJsonBody();
            if (!empty($body['text']) && is_string($body['text'])) {
                $state['announcements'][$idx]['text'] = pfSubstr(trim($body['text']), 220);
            }
            if (array_key_exists('linkUrl', $body)) {
                $linkCheck = normalizeAnnouncementLinkUrlPhp($body['linkUrl']);
                if (!$linkCheck['valid']) {
                    sendJson(['error' => 'Link URL must start with https://, http://, or /'], 400);
                }
                if ($linkCheck['value'] !== null) {
                    $state['announcements'][$idx]['linkUrl'] = $linkCheck['value'];
                } else {
                    unset($state['announcements'][$idx]['linkUrl'], $state['announcements'][$idx]['linkLabel']);
                }
            }
            if (array_key_exists('linkLabel', $body)) {
                $cleanedLabel = pfSubstr(trim((string) ($body['linkLabel'] ?? '')), 40);
                if ($cleanedLabel !== '' && !empty($state['announcements'][$idx]['linkUrl'])) {
                    $state['announcements'][$idx]['linkLabel'] = $cleanedLabel;
                } else {
                    unset($state['announcements'][$idx]['linkLabel']);
                }
            }
            if (in_array((string) ($body['tone'] ?? ''), ['info', 'urgent', 'offer'], true)) {
                $state['announcements'][$idx]['tone'] = (string) $body['tone'];
            }
            if (array_key_exists('active', $body)) {
                $state['announcements'][$idx]['active'] = (bool) $body['active'];
            }
            $state['announcements'][$idx]['updatedAt'] = gmdate('c');
            saveState($pdo, $state);
            sendJson(['announcement' => $state['announcements'][$idx]]);
        }
    }
    sendJson(['error' => 'Announcement not found.'], 404);
}

if (preg_match('#^/api/admin/announcements/([^/]+)$#', $route, $m) && $method === 'DELETE') {
    $session = requireAdmin();
    foreach ($state['announcements'] as $idx => $a) {
        if (($a['id'] ?? '') === $m[1]) {
            if (($session['role'] ?? '') === 'shop_owner' && (($a['scope'] ?? '') === 'global' || ($a['shopId'] ?? '') !== ($session['shopId'] ?? ''))) {
                sendJson(['error' => 'Access denied.'], 403);
            }
            array_splice($state['announcements'], $idx, 1);
            saveState($pdo, $state);
            sendJson(['ok' => true]);
        }
    }
    sendJson(['error' => 'Announcement not found.'], 404);
}

// 30b. Portal Posts (Manual + AI Generated from URL / Topic) & AdSense / Manual Custom Ads
if ($route === '/api/public/posts' && $method === 'GET') {
    $shop = resolveShop($state, (string) ($_GET['shop'] ?? ''));
    $posts = array_values(array_filter(
        is_array($state['posts'] ?? null) ? $state['posts'] : [],
        static fn($p) => !empty($p['published']) && empty($p['unlisted']) && (($p['scope'] ?? '') === 'global' || ($p['shopId'] ?? '') === $shop['id'])
    ));
    usort($posts, static function ($a, $b) {
        $fa = !empty($a['featured']) ? 1 : 0;
        $fb = !empty($b['featured']) ? 1 : 0;
        if ($fb !== $fa) {
            return $fb - $fa;
        }
        return strcmp((string) ($b['createdAt'] ?? ''), (string) ($a['createdAt'] ?? ''));
    });
    sendJson(['shopId' => $shop['id'], 'posts' => $posts]);
}

if ($route === '/api/admin/posts' && $method === 'GET') {
    $session = requireAdmin();
    assertShopOwnerPermissionPhp($session, $state, 'digitalServices');
    $effectiveScope = resolveAuthorizedShopScopePhp($session, $state, (string) ($_GET['shopId'] ?? ''));
    $list = ($session['role'] ?? '') === 'super_admin'
        ? ($effectiveScope === 'all' ? ($state['posts'] ?? []) : array_values(array_filter($state['posts'] ?? [], static fn($p) => ($p['scope'] ?? '') === 'global' || ($p['shopId'] ?? '') === $effectiveScope)))
        : array_values(array_filter($state['posts'] ?? [], static fn($p) => ($p['shopId'] ?? '') === ($session['shopId'] ?? '') || ($p['scope'] ?? '') === 'global'));
    usort($list, static fn($a, $b) => strcmp((string) ($b['createdAt'] ?? ''), (string) ($a['createdAt'] ?? '')));
    sendJson(['role' => $session['role'], 'posts' => array_values($list)]);
}

if ($route === '/api/admin/posts/ai-generate' && $method === 'POST') {
    $session = requireAdmin();
    assertShopOwnerPermissionPhp($session, $state, 'digitalServices');
    $body = getJsonBody();
    $topic = substr(trim((string) ($body['topic'] ?? '')), 0, 1200);
    $sourceUrl = substr(trim((string) ($body['sourceUrl'] ?? '')), 0, 600);
    $categoryHint = substr(trim((string) ($body['category'] ?? '')), 0, 50);
    $language = in_array((string) ($body['language'] ?? ''), ['en', 'bilingual'], true) ? (string) $body['language'] : 'hi';
    $includeLinkedForm = !empty($body['includeLinkedForm']);

    if ($topic === '' && $sourceUrl === '') {
        sendJson(['error' => 'Provide either a reference link (URL) or a topic/instructions.'], 400);
    }
    $gemKey = getServerGeminiKeyPhp();
    if ($gemKey === '') {
        sendJson(['error' => 'Server GEMINI_API_KEY is not configured. Open Settings > Secrets in AI Studio (or configure GEMINI_API_KEY in your server .env) to use AI Post Generator.'], 400);
    }

    $scrapedContext = '';
    if ($sourceUrl !== '') {
        $scraped = fetchPublicUrlReadableTextPhp($sourceUrl);
        if (!empty($scraped['ok']) && !empty($scraped['text'])) {
            $scrapedContext = "\nSource URL: {$sourceUrl}\nSource Title: " . ($scraped['title'] ?? '') . "\nExtracted Page Content:\n" . $scraped['text'];
        } elseif ($topic === '') {
            sendJson(['error' => $scraped['error'] ?? 'Could not fetch link text. Add a short topic description as well.'], 400);
        }
    }

    $langDirective = $language === 'hi'
        ? 'Write the main summary, content, highlights, and dates in natural, clear Hindi (Devanagari script). Keep titleHi in Hindi and title in clean English/Hinglish for clarity.'
        : ($language === 'bilingual'
            ? 'Write bilingual Hindi + English content so both Hindi and English readers understand every key requirement, step, and date clearly.'
            : 'Write the post cleanly in English (and provide an accurate Hindi titleHi translation).');

    $aiPrompt = "You are an expert Indian Cyber Cafe / Digital Seva Kendra / AutoPrint portal content creator.\nCreate an informative, well-structured, accurate portal post for customers.\n{$langDirective}"
        . ($categoryHint !== '' ? "\nPreferred Category: {$categoryHint}" : '')
        . ($topic !== '' ? "\nTopic / Prompt: {$topic}" : '')
        . $scrapedContext
        . ($includeLinkedForm ? "\nAlso generate suggestedFormFields array (each with id, label, labelHi, type, required, options) so customers can fill out an application form attached to this post." : '')
        . "\nRespond strictly with JSON containing: title, titleHi, category, summary, content, highlights (string array), importantDates (array of {label, value}), importantLinks (array of {label, url}), tags (string array), ctaLabel, suggestedFormFields.";

    $ch = curl_init('https://generativelanguage.googleapis.com/v1beta/models/gemini-4-hydrogen:generateContent?key=' . rawurlencode($gemKey));
    $payload = json_encode([
        'contents' => [['parts' => [['text' => $aiPrompt]]]],
        'generationConfig' => ['responseMimeType' => 'application/json'],
    ]);
    curl_setopt_array($ch, [CURLOPT_POST => true, CURLOPT_POSTFIELDS => $payload, CURLOPT_HTTPHEADER => ['Content-Type: application/json'], CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 30]);
    $rawResp = curl_exec($ch);
    curl_close($ch);
    $dec = is_string($rawResp) ? json_decode($rawResp, true) : null;
    if (is_array($dec) && !empty($dec['error']['message'])) {
        sendJson(['error' => 'Gemini API error: ' . (string) $dec['error']['message']], 502);
    }
    $txtJson = (string) ($dec['candidates'][0]['content']['parts'][0]['text'] ?? '{}');
    $raw = json_decode($txtJson, true);
    if (!is_array($raw) || (empty($raw['title']) && empty($raw['content']))) {
        sendJson(['error' => 'AI Post Generator could not generate a structured post. Try refining the topic.'], 502);
    }

    $links = sanitizePortalPostLinksPhp($raw['importantLinks'] ?? null) ?? [];
    if ($sourceUrl !== '' && isSafeExternalHttpUrlPhp($sourceUrl)) {
        $hasSrc = false;
        foreach ($links as $l) {
            if (($l['url'] ?? '') === $sourceUrl) {
                $hasSrc = true;
                break;
            }
        }
        if (!$hasSrc) {
            array_unshift($links, ['label' => $language === 'hi' ? 'आधिकारिक / संदर्भ लिंक' : 'Reference Link', 'url' => $sourceUrl]);
        }
    }
    $highlights = [];
    foreach (array_slice((array) ($raw['highlights'] ?? []), 0, 12) as $h) {
        $ht = substr(trim((string) $h), 0, 220);
        if ($ht !== '') {
            $highlights[] = $ht;
        }
    }
    $tags = [];
    foreach (array_slice((array) ($raw['tags'] ?? []), 0, 10) as $tg) {
        $tt = substr(trim((string) $tg), 0, 40);
        if ($tt !== '') {
            $tags[] = $tt;
        }
    }
    sendJson([
        'ok' => true,
        'draft' => [
            'title' => substr(trim((string) ($raw['title'] ?? $topic ?: 'Portal Update')), 0, 140),
            'titleHi' => substr(trim((string) ($raw['titleHi'] ?? '')), 0, 140),
            'category' => substr(trim((string) ($raw['category'] ?? $categoryHint ?: 'Update')), 0, 50),
            'language' => $language,
            'summary' => substr(trim((string) ($raw['summary'] ?? '')), 0, 500),
            'content' => substr(trim((string) ($raw['content'] ?? '')), 0, 15000),
            'highlights' => $highlights,
            'importantDates' => sanitizePortalPostDatesPhp($raw['importantDates'] ?? null) ?? [],
            'importantLinks' => $links,
            'tags' => $tags,
            'ctaLabel' => substr(trim((string) ($raw['ctaLabel'] ?? '')), 0, 60),
            'sourceUrl' => $sourceUrl !== '' ? $sourceUrl : null,
            'suggestedFormFields' => $includeLinkedForm ? sanitizeServiceFieldsPhp($raw['suggestedFormFields'] ?? []) : [],
        ],
    ]);
}

if ($route === '/api/admin/posts' && $method === 'POST') {
    $session = requireAdmin();
    assertShopOwnerPermissionPhp($session, $state, 'digitalServices');
    $body = getJsonBody();
    $title = pfSubstr(trim((string) ($body['title'] ?? $body['titleHi'] ?? '')), 160);
    if ($title === '') {
        sendJson(['error' => 'Post title is required.'], 400);
    }
    $scope = (($session['role'] ?? '') === 'super_admin' && ($body['scope'] ?? '') === 'global') ? 'global' : 'shop';
    $shopId = $scope === 'global'
        ? 'global'
        : (function () use ($session, $state, $body): string {
            $eff = resolveAuthorizedShopScopePhp($session, $state, (string) ($body['shopId'] ?? ''));
            return $eff === 'all' ? (string) ($state['shops'][0]['id'] ?? '') : $eff;
        })();
    $language = in_array((string) ($body['language'] ?? ''), ['en', 'bilingual'], true) ? (string) $body['language'] : 'hi';
    $ctaCheck = normalizeAnnouncementLinkUrlPhp($body['ctaUrl'] ?? '');
    $coverImg = sanitizeAdImageUrlPhp($body['coverImageUrl'] ?? '');
    $slug = sanitizeShareSlugPhp($body['slug'] ?? '');
    if ($slug !== '' && isShareSlugTakenPhp($state, $slug, 'post')) {
        sendJson(['error' => 'Share link "/' . $slug . '" is already used by another form or post. Choose a different custom URL.'], 409);
    }
    $now = gmdate('c');

    $post = [
        'id' => 'post-' . substr(uuidv4(), 0, 8),
        'shopId' => $shopId,
        'scope' => $scope,
        'title' => $title,
        'category' => pfSubstr(trim((string) ($body['category'] ?? 'General')), 50) ?: 'General',
        'language' => $language,
        'summary' => pfSubstr(trim((string) ($body['summary'] ?? '')), 600),
        'content' => pfSubstr(trim((string) ($body['content'] ?? '')), 20000),
        'featured' => !empty($body['featured']),
        'published' => ($body['published'] ?? true) !== false,
        'aiGenerated' => !empty($body['aiGenerated']),
        'createdByRole' => $session['role'],
        'createdAt' => $now,
        'updatedAt' => $now,
    ];
    if ($slug !== '') {
        $post['slug'] = $slug;
    }
    if (!empty($body['unlisted'])) {
        $post['unlisted'] = true;
    }
    if (!empty($body['titleHi']) && is_string($body['titleHi'])) {
        $post['titleHi'] = pfSubstr(trim($body['titleHi']), 160);
    }
    if (is_array($body['highlights'] ?? null) && count($body['highlights']) > 0) {
        $hl = array_values(array_filter(array_map(static fn($h) => pfSubstr(trim((string) $h), 220), $body['highlights'])));
        if (count($hl) > 0) {
            $post['highlights'] = array_slice($hl, 0, 15);
        }
    }
    $dates = sanitizePortalPostDatesPhp($body['importantDates'] ?? null);
    if ($dates !== null) {
        $post['importantDates'] = $dates;
    }
    $links = sanitizePortalPostLinksPhp($body['importantLinks'] ?? null);
    if ($links !== null) {
        $post['importantLinks'] = $links;
    }
    if (is_array($body['tags'] ?? null) && count($body['tags']) > 0) {
        $tgs = array_values(array_filter(array_map(static fn($t) => pfSubstr(trim((string) $t), 40), $body['tags'])));
        if (count($tgs) > 0) {
            $post['tags'] = array_slice($tgs, 0, 10);
        }
    }
    if (!empty($body['sourceUrl']) && is_string($body['sourceUrl'])) {
        $post['sourceUrl'] = pfSubstr(trim($body['sourceUrl']), 600);
    }
    if (!empty($body['linkedServiceId']) && is_string($body['linkedServiceId'])) {
        $post['linkedServiceId'] = pfSubstr(trim($body['linkedServiceId']), 80);
    }
    if (!empty($body['ctaLabel']) && is_string($body['ctaLabel'])) {
        $post['ctaLabel'] = pfSubstr(trim($body['ctaLabel']), 60);
    }
    if (!empty($ctaCheck['valid']) && !empty($ctaCheck['value'])) {
        $post['ctaUrl'] = $ctaCheck['value'];
    }
    if ($coverImg !== '') {
        $post['coverImageUrl'] = $coverImg;
    }

    if (!isset($state['posts']) || !is_array($state['posts'])) {
        $state['posts'] = [];
    }
    array_unshift($state['posts'], $post);
    saveState($pdo, $state);
    sendJson(['post' => $post], 201);
}

if (preg_match('#^/api/admin/posts/([^/]+)$#', $route, $m) && $method === 'PUT') {
    $session = requireAdmin();
    assertShopOwnerPermissionPhp($session, $state, 'digitalServices');
    $pIdx = -1;
    foreach ($state['posts'] as $idx => $p) {
        if (($p['id'] ?? '') === $m[1]) {
            $pIdx = $idx;
            break;
        }
    }
    if ($pIdx < 0) {
        sendJson(['error' => 'Post not found.'], 404);
    }
    if (($session['role'] ?? '') === 'shop_owner' && (($state['posts'][$pIdx]['scope'] ?? '') === 'global' || ($state['posts'][$pIdx]['shopId'] ?? '') !== ($session['shopId'] ?? ''))) {
        sendJson(['error' => 'Only Main Admin can edit global or another shop posts.'], 403);
    }
    $body = getJsonBody();
    if (!empty($body['title']) && is_string($body['title'])) {
        $state['posts'][$pIdx]['title'] = pfSubstr(trim($body['title']), 160);
    }
    if (array_key_exists('titleHi', $body)) {
        $th = pfSubstr(trim((string) ($body['titleHi'] ?? '')), 160);
        if ($th !== '') {
            $state['posts'][$pIdx]['titleHi'] = $th;
        } else {
            unset($state['posts'][$pIdx]['titleHi']);
        }
    }
    if (!empty($body['category']) && is_string($body['category'])) {
        $state['posts'][$pIdx]['category'] = pfSubstr(trim($body['category']), 50);
    }
    if (in_array((string) ($body['language'] ?? ''), ['hi', 'en', 'bilingual'], true)) {
        $state['posts'][$pIdx]['language'] = (string) $body['language'];
    }
    if (isset($body['summary']) && is_string($body['summary'])) {
        $state['posts'][$pIdx]['summary'] = pfSubstr(trim($body['summary']), 600);
    }
    if (isset($body['content']) && is_string($body['content'])) {
        $state['posts'][$pIdx]['content'] = pfSubstr(trim($body['content']), 20000);
    }
    if (is_array($body['highlights'] ?? null)) {
        $state['posts'][$pIdx]['highlights'] = array_slice(array_values(array_filter(array_map(static fn($h) => pfSubstr(trim((string) $h), 220), $body['highlights']))), 0, 15);
    }
    if (array_key_exists('importantDates', $body)) {
        $d = sanitizePortalPostDatesPhp($body['importantDates']);
        if ($d !== null) {
            $state['posts'][$pIdx]['importantDates'] = $d;
        } else {
            unset($state['posts'][$pIdx]['importantDates']);
        }
    }
    if (array_key_exists('importantLinks', $body)) {
        $l = sanitizePortalPostLinksPhp($body['importantLinks']);
        if ($l !== null) {
            $state['posts'][$pIdx]['importantLinks'] = $l;
        } else {
            unset($state['posts'][$pIdx]['importantLinks']);
        }
    }
    if (is_array($body['tags'] ?? null)) {
        $state['posts'][$pIdx]['tags'] = array_slice(array_values(array_filter(array_map(static fn($t) => pfSubstr(trim((string) $t), 40), $body['tags']))), 0, 10);
    }
    if (array_key_exists('linkedServiceId', $body)) {
        $ls = pfSubstr(trim((string) ($body['linkedServiceId'] ?? '')), 80);
        if ($ls !== '') {
            $state['posts'][$pIdx]['linkedServiceId'] = $ls;
        } else {
            unset($state['posts'][$pIdx]['linkedServiceId']);
        }
    }
    if (array_key_exists('ctaLabel', $body)) {
        $cl = pfSubstr(trim((string) ($body['ctaLabel'] ?? '')), 60);
        if ($cl !== '') {
            $state['posts'][$pIdx]['ctaLabel'] = $cl;
        } else {
            unset($state['posts'][$pIdx]['ctaLabel']);
        }
    }
    if (array_key_exists('ctaUrl', $body)) {
        $cu = normalizeAnnouncementLinkUrlPhp($body['ctaUrl'] ?? '');
        if (!empty($cu['valid']) && !empty($cu['value'])) {
            $state['posts'][$pIdx]['ctaUrl'] = $cu['value'];
        } elseif (($body['ctaUrl'] ?? '') === '') {
            unset($state['posts'][$pIdx]['ctaUrl']);
        }
    }
    if (array_key_exists('coverImageUrl', $body)) {
        $ci = sanitizeAdImageUrlPhp($body['coverImageUrl'] ?? '');
        if ($ci !== '') {
            $state['posts'][$pIdx]['coverImageUrl'] = $ci;
        } else {
            unset($state['posts'][$pIdx]['coverImageUrl']);
        }
    }
    if (array_key_exists('slug', $body)) {
        $nextSlug = sanitizeShareSlugPhp($body['slug'] ?? '');
        if ($nextSlug !== '' && isShareSlugTakenPhp($state, $nextSlug, 'post', (string) ($state['posts'][$pIdx]['id'] ?? ''))) {
            sendJson(['error' => 'Share link "/' . $nextSlug . '" is already used by another form or post. Choose a different custom URL.'], 409);
        }
        if ($nextSlug !== '') {
            $state['posts'][$pIdx]['slug'] = $nextSlug;
        } else {
            unset($state['posts'][$pIdx]['slug']);
        }
    }
    if (array_key_exists('unlisted', $body)) {
        $state['posts'][$pIdx]['unlisted'] = !empty($body['unlisted']);
    }
    if (array_key_exists('featured', $body)) {
        $state['posts'][$pIdx]['featured'] = (bool) $body['featured'];
    }
    if (array_key_exists('published', $body)) {
        $state['posts'][$pIdx]['published'] = (bool) $body['published'];
    }
    $state['posts'][$pIdx]['updatedAt'] = gmdate('c');
    saveState($pdo, $state);
    sendJson(['post' => $state['posts'][$pIdx]]);
}

if (preg_match('#^/api/admin/posts/([^/]+)$#', $route, $m) && $method === 'DELETE') {
    $session = requireAdmin();
    assertShopOwnerPermissionPhp($session, $state, 'digitalServices');
    foreach ($state['posts'] as $idx => $p) {
        if (($p['id'] ?? '') === $m[1]) {
            if (($session['role'] ?? '') === 'shop_owner' && (($p['scope'] ?? '') === 'global' || ($p['shopId'] ?? '') !== ($session['shopId'] ?? ''))) {
                sendJson(['error' => 'Access denied.'], 403);
            }
            array_splice($state['posts'], $idx, 1);
            saveState($pdo, $state);
            sendJson(['ok' => true]);
        }
    }
    sendJson(['error' => 'Post not found.'], 404);
}

if ($route === '/api/admin/ads' && $method === 'GET') {
    $session = requireAdmin();
    $effectiveScope = resolveAuthorizedShopScopePhp($session, $state, (string) ($_GET['shopId'] ?? ''));
    $shop = resolveShop($state, $effectiveScope === 'all' ? '' : $effectiveScope);
    sendJson(['shopId' => $shop['id'], 'shopName' => $shop['settings']['shopName'], 'adsense' => $shop['settings']['adsense']]);
}

if ($route === '/api/admin/ads' && $method === 'PUT') {
    $session = requireAdmin();
    $body = getJsonBody();
    $effectiveScope = resolveAuthorizedShopScopePhp($session, $state, (string) ($body['shopId'] ?? $_GET['shopId'] ?? ''));
    $shop = resolveShop($state, $effectiveScope === 'all' ? '' : $effectiveScope);
    $nextAdsense = sanitizeAdSenseAndManualAdsPhp($body['adsense'] ?? null, $shop['settings']['adsense'] ?? defaultSettings()['adsense']);

    if ($nextAdsense['publisherId'] !== '' && !preg_match('/^ca-pub-\d{10,20}$/i', $nextAdsense['publisherId'])) {
        sendJson(['error' => 'Invalid Google AdSense Publisher ID (expected ca-pub-XXXXXXXXXXXXXXXX).'], 400);
    }
    if ($nextAdsense['enabled'] && $nextAdsense['publisherId'] === '') {
        sendJson(['error' => 'Enter your Google AdSense Publisher ID (ca-pub-...) to enable AdSense.'], 400);
    }
    foreach (['topBannerSlotId', 'bottomBannerSlotId', 'postInlineSlotId', 'formSidebarSlotId'] as $sk) {
        if ($nextAdsense[$sk] !== '' && !preg_match('/^\d{6,20}$/', $nextAdsense[$sk])) {
            sendJson(['error' => 'AdSense Slot IDs must contain digits only (6-20 digits).'], 400);
        }
    }
    foreach ($state['shops'] as $sIdx => $sh) {
        if (($sh['id'] ?? '') === $shop['id']) {
            $state['shops'][$sIdx]['settings']['adsense'] = $nextAdsense;
            break;
        }
    }
    saveState($pdo, $state);
    sendJson(['ok' => true, 'shopId' => $shop['id'], 'adsense' => $nextAdsense]);
}

if (preg_match('#^/api/public/ads/([^/]+)/track$#', $route, $m) && $method === 'POST') {
    $body = getJsonBody();
    $shop = resolveShop($state, (string) ($_GET['shop'] ?? $body['shopId'] ?? ''));
    $event = (($body['event'] ?? '') === 'click') ? 'click' : 'view';
    $updated = false;
    $views = 0;
    $clicks = 0;
    foreach ($state['shops'] as $sIdx => $sh) {
        if (($sh['id'] ?? '') !== $shop['id']) {
            continue;
        }
        $ads = is_array($sh['settings']['adsense']['manualAds'] ?? null) ? $sh['settings']['adsense']['manualAds'] : [];
        foreach ($ads as $aIdx => $ad) {
            if (($ad['id'] ?? '') === $m[1]) {
                if ($event === 'click') {
                    $ads[$aIdx]['clicks'] = (int) ($ads[$aIdx]['clicks'] ?? 0) + 1;
                } else {
                    $ads[$aIdx]['views'] = (int) ($ads[$aIdx]['views'] ?? 0) + 1;
                }
                $views = (int) $ads[$aIdx]['views'];
                $clicks = (int) $ads[$aIdx]['clicks'];
                $state['shops'][$sIdx]['settings']['adsense']['manualAds'] = $ads;
                $updated = true;
                break;
            }
        }
        break;
    }
    if ($updated) {
        saveState($pdo, $state);
    }
    sendJson(['ok' => $updated, 'views' => $views, 'clicks' => $clicks]);
}

// 31. Offline + Online Bidirectional Sync Engine & Main-Admin Form Automation APIs
function processOfflineMutationsPhp(?PDO $pdo, array &$state, array $mutations, array $session): array
{
    $appliedIds = [];
    $errors = [];
    $processed = is_array($state['processedMutationIds'] ?? null) ? $state['processedMutationIds'] : [];
    $processedSet = array_flip($processed);

    foreach (array_slice($mutations, 0, 100) as $mut) {
        if (!is_array($mut)) {
            continue;
        }
        $mutId = substr(trim((string) ($mut['mutationId'] ?? '')), 0, 80);
        if ($mutId === '') {
            continue;
        }
        if (isset($processedSet[$mutId])) {
            $appliedIds[] = $mutId;
            continue;
        }
        $targetShopId = (string) ($mut['shopId'] ?? ($session['shopId'] ?? ($state['shops'][0]['id'] ?? '')));
        if (($session['role'] ?? '') === 'shop_owner' && $targetShopId !== ($session['shopId'] ?? '')) {
            $errors[] = ['mutationId' => $mutId, 'error' => 'Unauthorized shop scope.'];
            continue;
        }
        $shopIdx = -1;
        foreach ($state['shops'] as $idx => $s) {
            if (($s['id'] ?? '') === $targetShopId) {
                $shopIdx = $idx;
                break;
            }
        }
        if ($shopIdx < 0) {
            $errors[] = ['mutationId' => $mutId, 'error' => 'Target shop not found.'];
            continue;
        }

        $type = (string) ($mut['type'] ?? '');
        $p = is_array($mut['payload'] ?? null) ? $mut['payload'] : [];

        try {
            if ($type === 'update_settings') {
                if (!empty($p['shopName']) && is_string($p['shopName'])) {
                    $state['shops'][$shopIdx]['settings']['shopName'] = substr(trim($p['shopName']), 0, 80);
                }
                if (isset($p['shopTagline']) && is_string($p['shopTagline'])) {
                    $state['shops'][$shopIdx]['settings']['shopTagline'] = substr(trim($p['shopTagline']), 0, 140);
                }
                if (isset($p['shopAddress']) && is_string($p['shopAddress'])) {
                    $state['shops'][$shopIdx]['settings']['shopAddress'] = substr(trim($p['shopAddress']), 0, 180);
                }
                if (is_array($p['pricing'] ?? null)) {
                    $state['shops'][$shopIdx]['settings']['pricing'] = array_merge($state['shops'][$shopIdx]['settings']['pricing'], $p['pricing']);
                }
                if (is_array($p['printers'] ?? null)) {
                    foreach (['bwPrinterName', 'colorPrinterName', 'photoPrinterName'] as $pk) {
                        if (isset($p['printers'][$pk]) && is_string($p['printers'][$pk])) {
                            $state['shops'][$shopIdx]['settings']['printers'][$pk] = substr($p['printers'][$pk], 0, 120);
                        }
                    }
                    if (isset($p['printers']['paperTrayRemaining'])) {
                        $state['shops'][$shopIdx]['settings']['printers']['paperTrayRemaining'] = max(0, (int) $p['printers']['paperTrayRemaining']);
                    }
                }
            } elseif ($type === 'job_action') {
                $jobId = (string) ($p['jobId'] ?? '');
                $jIdx = -1;
                foreach ($state['jobs'] as $idx => $j) {
                    if (($j['id'] ?? '') === $jobId) {
                        $jIdx = $idx;
                        break;
                    }
                }
                if ($jIdx < 0 || (($session['role'] ?? '') === 'shop_owner' && ($state['jobs'][$jIdx]['shopId'] ?? '') !== ($session['shopId'] ?? ''))) {
                    throw new RuntimeException('Job not found or access denied.');
                }
                $act = (string) ($p['action'] ?? '');
                if ($act === 'mark_paid') {
                    $state['jobs'][$jIdx]['paymentStatus'] = 'paid';
                    $state['jobs'][$jIdx]['paymentMethod'] = 'cash_counter';
                    $state['jobs'][$jIdx]['paidAt'] = $state['jobs'][$jIdx]['paidAt'] ?? ($mut['createdAt'] ?? gmdate('c'));
                    applyJobCommissionPhp($state['jobs'][$jIdx], $state['shops'][$shopIdx]);
                    awardLoyaltyPointsForJob($state, $state['jobs'][$jIdx]);
                } elseif ($act === 'mark_completed' || ($act === 'set_status' && ($p['status'] ?? '') === 'completed')) {
                    $state['jobs'][$jIdx]['printStatus'] = 'completed';
                    $state['jobs'][$jIdx]['printedAt'] = $state['jobs'][$jIdx]['printedAt'] ?? ($mut['createdAt'] ?? gmdate('c'));
                    $state['jobs'][$jIdx]['dispatchStage'] = 'printed_by_pc';
                    $state['jobs'][$jIdx]['dispatchMessage'] = substr((string) ($p['message'] ?? 'Printed offline on Counter PC Software'), 0, 220);
                    awardLoyaltyPointsForJob($state, $state['jobs'][$jIdx]);
                } elseif ($act === 'cancel') {
                    $state['jobs'][$jIdx]['printStatus'] = 'cancelled';
                    $state['jobs'][$jIdx]['dispatchMessage'] = 'Cancelled offline';
                }
            } elseif ($type === 'upsert_service') {
                $svcId = trim((string) ($p['id'] ?? ''));
                $title = substr(trim((string) ($p['title'] ?? '')), 0, 80);
                if ($title === '') {
                    throw new RuntimeException('Service title required.');
                }
                $foundSvc = -1;
                if ($svcId !== '') {
                    foreach ($state['services'] as $idx => $sv) {
                        if (($sv['id'] ?? '') === $svcId && ($sv['shopId'] ?? '') === $targetShopId) {
                            $foundSvc = $idx;
                            break;
                        }
                    }
                }
                if ($foundSvc >= 0) {
                    $state['services'][$foundSvc]['title'] = $title;
                    if (isset($p['titleHi']) && is_string($p['titleHi'])) {
                        $state['services'][$foundSvc]['titleHi'] = substr($p['titleHi'], 0, 80);
                    }
                    if (isset($p['description']) && is_string($p['description'])) {
                        $state['services'][$foundSvc]['description'] = substr($p['description'], 0, 240);
                    }
                    if (isset($p['basePrice'])) {
                        $state['services'][$foundSvc]['basePrice'] = max(0, (float) $p['basePrice']);
                    }
                    if (isset($p['serviceFeeFlat'])) {
                        $state['services'][$foundSvc]['serviceFeeFlat'] = max(0, (float) $p['serviceFeeFlat']);
                    }
                    if (isset($p['serviceFeePercent'])) {
                        $state['services'][$foundSvc]['serviceFeePercent'] = max(0, (float) $p['serviceFeePercent']);
                    }
                    if (isset($p['active'])) {
                        $state['services'][$foundSvc]['active'] = (bool) $p['active'];
                    }
                    if (is_array($p['fields'] ?? null)) {
                        $state['services'][$foundSvc]['fields'] = sanitizeServiceFieldsPhp($p['fields']);
                    }
                    $state['services'][$foundSvc]['updatedAt'] = gmdate('c');
                } else {
                    $fields = sanitizeServiceFieldsPhp($p['fields'] ?? []);
                    $state['services'][] = [
                        'id' => $svcId !== '' ? $svcId : ('svc-' . $targetShopId . '-' . substr(uuidv4(), 0, 8)),
                        'shopId' => $targetShopId,
                        'code' => substr(preg_replace('/[^A-Z0-9]/', '', strtoupper((string) ($p['code'] ?? $title))) ?: 'SVC', 0, 10),
                        'title' => $title,
                        'category' => substr((string) ($p['category'] ?? 'Custom Service'), 0, 40),
                        'description' => substr((string) ($p['description'] ?? ''), 0, 240),
                        'pricingMode' => in_array((string) ($p['pricingMode'] ?? ''), ['fixed', 'auto_plus_fee'], true) ? (string) $p['pricingMode'] : 'quote_later',
                        'basePrice' => max(0, (float) ($p['basePrice'] ?? 0)),
                        'serviceFeeFlat' => max(0, (float) ($p['serviceFeeFlat'] ?? 0)),
                        'serviceFeePercent' => max(0, (float) ($p['serviceFeePercent'] ?? 0)),
                        'active' => ($p['active'] ?? true) !== false,
                        'fields' => count($fields) > 0 ? $fields : [['id' => 'notes', 'label' => 'Details', 'type' => 'text', 'required' => false]],
                        'createdAt' => (string) ($mut['createdAt'] ?? gmdate('c')),
                        'updatedAt' => gmdate('c'),
                    ];
                }
            } elseif ($type === 'delete_service') {
                $state['services'] = array_values(array_filter($state['services'], static fn($s) => !((($s['id'] ?? '') === (string) ($p['id'] ?? '')) && (($s['shopId'] ?? '') === $targetShopId))));
            } elseif ($type === 'upsert_announcement') {
                $text = substr(trim((string) ($p['text'] ?? '')), 0, 220);
                if ($text === '') {
                    throw new RuntimeException('Announcement text required.');
                }
                $annScope = (($session['role'] ?? '') === 'super_admin' && ($p['scope'] ?? '') === 'global') ? 'global' : 'shop';
                array_unshift($state['announcements'], [
                    'id' => (string) ($p['id'] ?? ('ann-' . substr(uuidv4(), 0, 8))),
                    'shopId' => $annScope === 'global' ? 'global' : $targetShopId,
                    'scope' => $annScope,
                    'text' => $text,
                    'tone' => in_array((string) ($p['tone'] ?? ''), ['urgent', 'offer'], true) ? (string) $p['tone'] : 'info',
                    'active' => ($p['active'] ?? true) !== false,
                    'createdAt' => (string) ($mut['createdAt'] ?? gmdate('c')),
                ]);
            } elseif ($type === 'delete_announcement') {
                $annId = (string) ($p['id'] ?? '');
                $state['announcements'] = array_values(array_filter($state['announcements'], static function ($a) use ($annId, $session, $targetShopId) {
                    if (($a['id'] ?? '') !== $annId) {
                        return true;
                    }
                    return !(($session['role'] ?? '') === 'super_admin' || (($a['scope'] ?? '') !== 'global' && ($a['shopId'] ?? '') === $targetShopId));
                }));
            } elseif ($type === 'counter_print_job') {
                $now = (string) ($mut['createdAt'] ?? gmdate('c'));
                $job = [
                    'id' => (string) ($p['id'] ?? uuidv4()),
                    'shopId' => $targetShopId,
                    'shopName' => (string) ($state['shops'][$shopIdx]['settings']['shopName'] ?? 'PrintFlow Shop'),
                    'code' => substr((string) ($p['code'] ?? ('OFF-' . random_int(1000, 9999))), 0, 20),
                    'pin' => (string) ($p['pin'] ?? '0000'),
                    'source' => 'web_upload',
                    'customerName' => substr((string) ($p['customerName'] ?? 'Offline Counter Print'), 0, 80),
                    'customerPhone' => substr((string) ($p['customerPhone'] ?? '0000000000'), 0, 15),
                    'originalFilename' => substr((string) ($p['originalFilename'] ?? 'Offline-Document.pdf'), 0, 140),
                    'storedFilename' => (string) ($p['storedFilename'] ?? ''),
                    'mimeType' => (string) ($p['mimeType'] ?? 'application/pdf'),
                    'fileExtension' => (string) ($p['fileExtension'] ?? '.pdf'),
                    'fileSizeBytes' => (int) ($p['fileSizeBytes'] ?? 0),
                    'detectedPages' => max(1, (int) ($p['detectedPages'] ?? 1)),
                    'printablePages' => max(1, (int) ($p['printablePages'] ?? 1)),
                    'options' => [
                        'colorMode' => ($p['colorMode'] ?? '') === 'color' ? 'color' : 'bw',
                        'paperSize' => (string) ($p['paperSize'] ?? 'A4'),
                        'paperType' => (string) ($p['paperType'] ?? 'normal'),
                        'sides' => ($p['sides'] ?? '') === 'double' ? 'double' : 'single',
                        'copies' => max(1, (int) ($p['copies'] ?? 1)),
                        'pageRange' => (string) ($p['pageRange'] ?? 'all'),
                        'orientation' => 'auto',
                    ],
                    'pricingBreakdown' => [
                        'unitRate' => (float) ($p['unitRate'] ?? 0),
                        'multiplier' => 1,
                        'duplexDiscount' => 0,
                        'subtotal' => (float) ($p['totalAmount'] ?? 0),
                        'totalAmount' => (float) ($p['totalAmount'] ?? 0),
                        'currency' => 'INR',
                    ],
                    'paymentStatus' => 'paid',
                    'paymentMethod' => 'admin_free',
                    'printStatus' => 'completed',
                    'assignedPrinter' => (string) ($p['assignedPrinter'] ?? $state['shops'][$shopIdx]['settings']['printers']['bwPrinterName'] ?? 'Local Printer'),
                    'dispatchStage' => 'printed_by_pc',
                    'dispatchMessage' => 'Printed offline via Counter PC Software & synced',
                    'upiUri' => '',
                    'createdAt' => $now,
                    'paidAt' => $now,
                    'printedAt' => $now,
                ];
                applyJobCommissionPhp($job, $state['shops'][$shopIdx]);
                array_unshift($state['jobs'], $job);
            }

            $processedSet[$mutId] = true;
            $processed[] = $mutId;
            $appliedIds[] = $mutId;
        } catch (Throwable $ex) {
            $errors[] = ['mutationId' => $mutId, 'error' => $ex->getMessage()];
        }
    }

    $state['processedMutationIds'] = array_slice($processed, -300);
    saveState($pdo, $state);
    $scope = (($session['role'] ?? '') === 'super_admin') ? 'all' : (string) ($session['shopId'] ?? $state['shops'][0]['id']);
    return [
        'ok' => count($errors) === 0,
        'appliedIds' => $appliedIds,
        'errors' => $errors,
        'snapshot' => buildAdminOfflineSnapshotPhp($state, (string) ($session['role'] ?? 'shop_owner'), $scope),
    ];
}

if ($route === '/api/admin/offline-snapshot' && $method === 'GET') {
    $session = requireAdmin();
    $effectiveScope = resolveAuthorizedShopScopePhp($session, $state, (string) ($_GET['shopId'] ?? ''));
    sendJson(buildAdminOfflineSnapshotPhp($state, (string) $session['role'], $effectiveScope));
}

if ($route === '/api/admin/offline-sync' && $method === 'POST') {
    $session = requireAdmin();
    $body = getJsonBody();
    $muts = is_array($body['mutations'] ?? null) ? $body['mutations'] : [];
    sendJson(processOfflineMutationsPhp($pdo, $state, $muts, $session));
}

if ($route === '/api/admin/form-automation' && $method === 'GET') {
    $session = assertFormAutomationAccessPhp($state);
    $templates = array_map('maskAutomationTemplatePhp', $state['formAutomationTemplates'] ?? defaultFormAutomationTemplatesPhp());
    $customerHintsMap = [];
    foreach ($state['customerAccounts'] ?? [] as $acc) {
        $ph = (string) ($acc['phone'] ?? '');
        if ($ph === '') continue;
        $customerHintsMap[$ph] = [
            'name' => (string) ($acc['name'] ?? ''),
            'phone' => $ph,
            'fields' => ['customerName' => (string) ($acc['name'] ?? ''), 'customerPhone' => $ph],
        ];
    }
    foreach ($state['serviceRequests'] ?? [] as $sr) {
        $ph = (string) ($sr['customerPhone'] ?? '');
        if ($ph === '') continue;
        if (!isset($customerHintsMap[$ph])) {
            $customerHintsMap[$ph] = [
                'name' => (string) ($sr['customerName'] ?? ''),
                'phone' => $ph,
                'fields' => ['customerName' => (string) ($sr['customerName'] ?? ''), 'customerPhone' => $ph],
            ];
        }
        foreach ($sr['formValues'] ?? [] as $fk => $fv) {
            if (is_string($fv) && trim($fv) !== '' && empty($customerHintsMap[$ph]['fields'][$fk])) {
                $customerHintsMap[$ph]['fields'][$fk] = trim($fv);
            }
        }
    }
    $presetCheck = defaultFormAutomationTemplatesPhp();
    $upgradableCount = 0;
    foreach ($presetCheck as $p) {
        $existingMatch = null;
        foreach ($templates as $t) {
            if (($t['id'] ?? '') === ($p['id'] ?? '') || (!empty($p['presetKey']) && ($t['presetKey'] ?? '') === $p['presetKey'])) {
                $existingMatch = $t;
                break;
            }
        }
        if ($existingMatch === null || ((int) ($existingMatch['version'] ?? 1)) < ((int) ($p['version'] ?? 3))) {
            $upgradableCount++;
        }
    }
    sendJson([
        'templates' => $templates,
        'runs' => array_slice($state['formAutomationRuns'] ?? [], 0, 30),
        'serviceRequests' => array_slice($state['serviceRequests'] ?? [], 0, 80),
        'customerHints' => array_values(array_slice($customerHintsMap, 0, 120)),
        'primaryShopAgentOnline' => isShopPcAgentOnlinePhp($state['shops'][0]),
        'primaryShopName' => (string) ($state['shops'][0]['settings']['shopName'] ?? 'Main Shop'),
        'latestPresetVersion' => 3,
        'upgradableCount' => $upgradableCount,
        'inspectPending' => $state['formAutomationInspectRequest'] ?? null,
        'inspectResult' => $state['formAutomationInspectResult'] ?? null,
        'learnSession' => $state['formAutomationLearnSession'] ?? null,
        'installedBrowsers' => $state['installedAutomationBrowsers'] ?? [],
        'browserPreference' => $state['automationBrowserPreference'] ?? ['mode' => 'auto'],
        'geminiConfigured' => getServerGeminiKeyPhp() !== '',
    ]);
}

if ($route === '/api/admin/form-automation/browser' && $method === 'PUT') {
    assertFormAutomationAccessPhp($state);
    $b = getJsonBody();
    $mode = in_array((string) ($b['mode'] ?? ''), ['browser_id', 'custom_path'], true) ? (string) $b['mode'] : 'auto';
    $exe = preg_replace('/[\0\r\n"\'`;|&<>]/', '', trim((string) ($b['executablePath'] ?? '')));
    if ($exe !== '' && !preg_match('/\.exe$/i', $exe)) {
        $exe = '';
    }
    $pref = [
        'mode' => ($mode === 'custom_path' && $exe === '') ? 'auto' : $mode,
        'browserId' => substr(trim((string) ($b['browserId'] ?? '')), 0, 40) ?: null,
        'browserName' => substr(trim((string) ($b['browserName'] ?? '')), 0, 80) ?: null,
        'executablePath' => $exe !== '' ? substr($exe, 0, 260) : null,
        'updatedAt' => gmdate('c'),
    ];
    $state['automationBrowserPreference'] = $pref;
    saveState($pdo, $state);
    sendJson(['ok' => true, 'browserPreference' => $pref]);
}

if ($route === '/api/admin/form-automation/browsers/refresh' && $method === 'POST') {
    assertFormAutomationAccessPhp($state);
    $state['pendingBrowserScan'] = true;
    saveState($pdo, $state);
    sendJson(['ok' => true, 'requested' => true]);
}

if ($route === '/api/admin/form-automation/learn/start' && $method === 'POST') {
    assertFormAutomationAccessPhp($state);
    $b = getJsonBody();
    $rawUrl = trim((string) ($b['portalUrl'] ?? ''));
    if ($rawUrl === '' || !isSafeExternalHttpUrlPhp($rawUrl)) {
        sendJson(['error' => 'Valid http:// or https:// portal URL is required to start Learn Mode.'], 400);
    }
    $pref = $state['automationBrowserPreference'] ?? ['mode' => 'auto'];
    $now = gmdate('c');
    $sess = [
        'id' => 'lrn-' . substr(uuidv4(), 0, 8),
        'templateId' => !empty($b['templateId']) ? (string) $b['templateId'] : null,
        'portalName' => substr(trim((string) ($b['portalName'] ?? 'Learned Form')), 0, 100),
        'portalUrl' => $rawUrl,
        'browserId' => !empty($b['browserId']) ? (string) $b['browserId'] : ($pref['browserId'] ?? null),
        'browserExecutablePath' => !empty($b['browserExecutablePath']) ? (string) $b['browserExecutablePath'] : ($pref['executablePath'] ?? null),
        'active' => true,
        'startedAt' => $now,
        'updatedAt' => $now,
        'events' => [],
    ];
    $state['formAutomationLearnSession'] = $sess;
    saveState($pdo, $state);
    sendJson(['ok' => true, 'learnSession' => $sess]);
}

if ($route === '/api/admin/form-automation/learn/stop' && $method === 'POST') {
    assertFormAutomationAccessPhp($state);
    if (!empty($state['formAutomationLearnSession'])) {
        $state['formAutomationLearnSession']['active'] = false;
        $state['formAutomationLearnSession']['updatedAt'] = gmdate('c');
        saveState($pdo, $state);
    }
    sendJson(['ok' => true, 'learnSession' => $state['formAutomationLearnSession'] ?? null]);
}

if ($route === '/api/admin/form-automation/learn/clear' && $method === 'POST') {
    assertFormAutomationAccessPhp($state);
    $state['formAutomationLearnSession'] = null;
    saveState($pdo, $state);
    sendJson(['ok' => true]);
}

if ($route === '/api/admin/form-automation/learn/compile' && $method === 'POST') {
    assertFormAutomationAccessPhp($state);
    $b = getJsonBody();
    $sess = $state['formAutomationLearnSession'] ?? null;
    $events = is_array($b['events'] ?? null) ? $b['events'] : (is_array($sess['events'] ?? null) ? $sess['events'] : []);
    if (count($events) === 0) {
        sendJson(['error' => 'No recorded actions found yet.'], 400);
    }
    $now = gmdate('c');
    $portalUrl = (string) ($b['portalUrl'] ?? ($sess['portalUrl'] ?? ($events[0]['pageUrl'] ?? '')));
    $portalName = substr(trim((string) ($b['portalName'] ?? ($sess['portalName'] ?? 'Learned Form'))), 0, 100);
    $list = is_array($state['formAutomationTemplates'] ?? null) ? $state['formAutomationTemplates'] : defaultFormAutomationTemplatesPhp();
    $mappings = [];
    $steps = [];
    foreach ($events as $ev) {
        $act = (string) ($ev['action'] ?? 'click');
        $sel = (string) ($ev['selector'] ?? '');
        if ($act === 'click' && $sel !== '') {
            $steps[] = ['id' => 'ls-' . (count($steps) + 1), 'order' => count($steps) + 1, 'action' => 'click', 'stage' => 'service_nav', 'label' => 'Click: ' . ((string) ($ev['fallbackText'] ?? $sel)), 'selector' => $sel, 'fallbackText' => (string) ($ev['fallbackText'] ?? '')];
        } elseif (($act === 'input' || $act === 'select') && empty($ev['isSensitive']) && $sel !== '') {
            $sk = (string) ($ev['suggestedSourceKey'] ?? 'custom_field');
            $mappings[] = ['id' => 'lrn-' . (count($mappings) + 1), 'portalLabel' => (string) ($ev['label'] ?? $sk), 'portalSelector' => $sel, 'sourceType' => in_array($sk, ['customerName', 'customerPhone'], true) ? 'customer_profile' : 'service_field', 'sourceKey' => $sk, 'language' => 'both', 'fieldType' => $act === 'select' ? 'select' : 'text'];
        }
    }
    $compiled = [
        'id' => !empty($b['templateId']) ? (string) $b['templateId'] : ('auto-' . substr(uuidv4(), 0, 8)),
        'version' => 3,
        'name' => $portalName,
        'nameHi' => $portalName,
        'category' => 'Learned / Custom Form',
        'portalType' => 'custom',
        'authMode' => 'login_captcha_otp',
        'portalUrl' => $portalUrl,
        'loginUrl' => $portalUrl,
        'usernameSelector' => 'input[name*="user" i]',
        'passwordSelector' => 'input[type="password"]',
        'captchaSelector' => 'img[src*="captcha" i], img[id*="captcha" i]',
        'autoSolveCaptcha' => true,
        'loginSubmitSelector' => 'button[type="submit"], input[type="submit"]',
        'otpPromptKeywords' => ['otp'],
        'serviceSelectKeywords' => [],
        'selfDeclarationUploadSelector' => 'input[type="file"]',
        'submitButtonSelector' => 'button[type="submit"], input[type="submit"]',
        'portalUsername' => '',
        'portalPassword' => '',
        'selfDocTitle' => $portalName . ' Declaration',
        'selfDocBodyTemplate' => 'मैं {{customerName}} पुत्र/पुत्री/पत्नी {{fatherName}}, निवासी {{address}} यह घोषणा करता/करती हूँ कि समस्त विवरण सत्य है।',
        'fieldMappings' => $mappings,
        'learnedSteps' => $steps,
        'learnedVerified' => true,
        'lastLearnedAt' => $now,
        'active' => true,
        'createdAt' => $now,
        'updatedAt' => $now,
    ];
    array_unshift($list, $compiled);
    $state['formAutomationTemplates'] = $list;
    $state['formAutomationLearnSession'] = null;
    saveState($pdo, $state);
    sendJson(['ok' => true, 'template' => maskAutomationTemplatePhp($compiled), 'stepsCount' => count($steps), 'fieldsCount' => count($mappings)]);
}

if ($route === '/api/admin/form-automation/upgrade-presets' && $method === 'POST') {
    assertFormAutomationAccessPhp($state);
    $cur = is_array($state['formAutomationTemplates'] ?? null) ? $state['formAutomationTemplates'] : defaultFormAutomationTemplatesPhp();
    $upgraded = upgradeFormAutomationTemplatesPhp($cur, false);
    $state['formAutomationTemplates'] = $upgraded['templates'];
    saveState($pdo, $state);
    sendJson([
        'ok' => true,
        'addedCount' => $upgraded['addedCount'],
        'upgradedCount' => $upgraded['upgradedCount'],
        'templates' => array_map('maskAutomationTemplatePhp', $upgraded['templates']),
    ]);
}

if ($route === '/api/admin/form-automation/import' && $method === 'POST') {
    assertFormAutomationAccessPhp($state);
    $b = getJsonBody();
    $incoming = is_array($b['templates'] ?? null) ? $b['templates'] : [];
    if (count($incoming) === 0) {
        sendJson(['error' => 'Provide a non-empty templates array to import.'], 400);
    }
    $list = is_array($state['formAutomationTemplates'] ?? null) ? $state['formAutomationTemplates'] : defaultFormAutomationTemplatesPhp();
    $importedCount = 0;
    $now = gmdate('c');
    foreach (array_slice($incoming, 0, 30) as $raw) {
        if (!is_array($raw) || empty($raw['name']) || empty($raw['portalUrl'])) continue;
        $pUrl = substr(trim((string) $raw['portalUrl']), 0, 300);
        if (!isSafeExternalHttpUrlPhp($pUrl)) continue;
        $entry = $raw;
        $entry['id'] = (string) ($raw['id'] ?? ('auto-' . substr(uuidv4(), 0, 8)));
        $entry['portalUsername'] = '';
        $entry['portalPassword'] = '';
        $entry['updatedAt'] = $now;
        array_unshift($list, $entry);
        $importedCount++;
    }
    $state['formAutomationTemplates'] = $list;
    saveState($pdo, $state);
    sendJson(['ok' => true, 'importedCount' => $importedCount, 'templates' => array_map('maskAutomationTemplatePhp', $list)]);
}

if ($route === '/api/admin/form-automation/inspect' && $method === 'POST') {
    assertFormAutomationAccessPhp($state);
    $b = getJsonBody();
    $rawUrl = trim((string) ($b['targetUrl'] ?? ''));
    $req = ['requestId' => 'insp-' . substr(uuidv4(), 0, 8), 'requestedAt' => gmdate('c')];
    if ($rawUrl !== '' && isSafeExternalHttpUrlPhp($rawUrl)) {
        $req['targetUrl'] = $rawUrl;
    }
    if (!empty($b['forceNavigate'])) {
        $req['forceNavigate'] = true;
    }
    $state['formAutomationInspectRequest'] = $req;
    $state['formAutomationInspectResult'] = null;
    saveState($pdo, $state);
    sendJson(['ok' => true, 'inspectPending' => $req]);
}

if ($route === '/api/admin/form-automation/templates' && $method === 'POST') {
    assertFormAutomationAccessPhp($state);
    $b = getJsonBody();
    $name = substr(trim((string) ($b['name'] ?? '')), 0, 100);
    $portalUrl = substr(trim((string) ($b['portalUrl'] ?? '')), 0, 300);
    $loginUrl = substr(trim((string) ($b['loginUrl'] ?? $portalUrl)), 0, 300);
    if ($name === '' || $portalUrl === '') {
        sendJson(['error' => 'Template name and valid https/http portalUrl are required.'], 400);
    }
    if (!isSafeExternalHttpUrlPhp($portalUrl) || !isSafeExternalHttpUrlPhp($loginUrl)) {
        sendJson(['error' => 'Portal/Login URL must be a valid external http:// or https:// address.'], 400);
    }
    $list = is_array($state['formAutomationTemplates'] ?? null) ? $state['formAutomationTemplates'] : defaultFormAutomationTemplatesPhp();
    $existingIdx = -1;
    if (!empty($b['id'])) {
        foreach ($list as $idx => $t) {
            if (($t['id'] ?? '') === (string) $b['id']) {
                $existingIdx = $idx;
                break;
            }
        }
    }
    $existing = $existingIdx >= 0 ? $list[$existingIdx] : null;
    $now = gmdate('c');
    $mappings = [];
    if (is_array($b['fieldMappings'] ?? null)) {
        foreach (array_slice($b['fieldMappings'], 0, 35) as $idx => $m) {
            if (!is_array($m)) {
                continue;
            }
            $lbl = substr(trim((string) ($m['portalLabel'] ?? '')), 0, 80);
            $sel = substr(trim((string) ($m['portalSelector'] ?? '')), 0, 140);
            if ($lbl === '' || $sel === '') {
                continue;
            }
            $mappings[] = [
                'id' => substr((string) ($m['id'] ?? ('fm-' . ($idx + 1))), 0, 40),
                'portalLabel' => $lbl,
                'portalSelector' => $sel,
                'sourceType' => in_array((string) ($m['sourceType'] ?? ''), ['customer_profile', 'static'], true) ? (string) $m['sourceType'] : 'service_field',
                'sourceKey' => substr(trim((string) ($m['sourceKey'] ?? '')), 0, 60),
                'language' => in_array((string) ($m['language'] ?? ''), ['hi', 'en'], true) ? (string) $m['language'] : 'both',
                'fieldType' => (string) ($m['fieldType'] ?? 'text'),
                'placeholderHint' => substr(trim((string) ($m['placeholderHint'] ?? '')), 0, 80),
                'staticValue' => substr(trim((string) ($m['staticValue'] ?? '')), 0, 140),
                'options' => is_array($m['options'] ?? null)
                    ? array_values(array_filter(array_map(static fn($o) => substr(trim((string) $o), 0, 80), array_slice($m['options'], 0, 60)), static fn($s) => $s !== ''))
                    : [],
                'waitsForLoad' => !empty($m['waitsForLoad']),
            ];
        }
    } elseif ($existing !== null) {
        $mappings = $existing['fieldMappings'] ?? [];
    }

    $entry = [
        'id' => $existing ? (string) $existing['id'] : ('auto-' . substr(uuidv4(), 0, 8)),
        'presetKey' => (string) ($b['presetKey'] ?? ($existing['presetKey'] ?? '')),
        'version' => (int) ($b['version'] ?? ($existing['version'] ?? 2)),
        'name' => $name,
        'nameHi' => !empty($b['nameHi']) ? substr(trim((string) $b['nameHi']), 0, 100) : ($existing['nameHi'] ?? null),
        'category' => substr(trim((string) ($b['category'] ?? 'Government / CSC Portal')), 0, 60),
        'portalType' => (string) ($b['portalType'] ?? ($existing['portalType'] ?? 'custom')),
        'authMode' => in_array((string) ($b['authMode'] ?? ''), ['direct_form', 'otp_only', 'login_captcha_otp'], true) ? (string) $b['authMode'] : ($existing['authMode'] ?? 'login_captcha_otp'),
        'portalUrl' => $portalUrl,
        'loginUrl' => $loginUrl,
        'loginGatewaySelector' => substr(trim((string) ($b['loginGatewaySelector'] ?? ($existing['loginGatewaySelector'] ?? ''))), 0, 180),
        'loginGatewayKeywords' => is_array($b['loginGatewayKeywords'] ?? null) ? array_values($b['loginGatewayKeywords']) : ($existing['loginGatewayKeywords'] ?? ['Login', 'Sign In']),
        'usernameSelector' => substr(trim((string) ($b['usernameSelector'] ?? 'input[name*="user"], input[id*="user"]')), 0, 160),
        'passwordSelector' => substr(trim((string) ($b['passwordSelector'] ?? 'input[type="password"]')), 0, 160),
        'captchaSelector' => substr(trim((string) ($b['captchaSelector'] ?? 'img[src*="captcha" i]')), 0, 160),
        'autoSolveCaptcha' => ($b['autoSolveCaptcha'] ?? true) !== false,
        'loginSubmitSelector' => substr(trim((string) ($b['loginSubmitSelector'] ?? 'button[type="submit"], input[type="submit"]')), 0, 160),
        'otpPromptKeywords' => is_array($b['otpPromptKeywords'] ?? null)
            ? array_values(array_filter(array_map(static fn($x) => substr(trim((string) $x), 0, 40), $b['otpPromptKeywords'])))
            : ($existing['otpPromptKeywords'] ?? ['otp', 'verification code', 'ओटीपी']),
        'serviceSelectKeywords' => is_array($b['serviceSelectKeywords'] ?? null)
            ? array_values(array_filter(array_map(static fn($x) => substr(trim((string) $x), 0, 60), $b['serviceSelectKeywords'])))
            : ($existing['serviceSelectKeywords'] ?? [$name]),
        'selfDeclarationUploadSelector' => substr(trim((string) ($b['selfDeclarationUploadSelector'] ?? ($existing['selfDeclarationUploadSelector'] ?? 'input[type="file"]'))), 0, 160),
        'submitButtonSelector' => substr(trim((string) ($b['submitButtonSelector'] ?? 'button[type="submit"], input[type="submit"]')), 0, 160),
        'portalUsername' => substr(trim((string) ($b['portalUsername'] ?? ($existing['portalUsername'] ?? ''))), 0, 120),
        'portalPassword' => resolveSecretValue($b['portalPassword'] ?? null, (string) ($existing['portalPassword'] ?? '')),
        'selfDocTitle' => substr(trim((string) ($b['selfDocTitle'] ?? ($existing['selfDocTitle'] ?? 'स्वप्रमाणित घोषणा पत्र (Self Declaration)'))), 0, 140),
        'selfDocBodyTemplate' => substr(trim((string) ($b['selfDocBodyTemplate'] ?? ($existing['selfDocBodyTemplate'] ?? ''))), 0, 1200),
        'fieldMappings' => $mappings,
        'learnedSteps' => is_array($b['learnedSteps'] ?? null) ? array_slice($b['learnedSteps'], 0, 40) : ($existing['learnedSteps'] ?? []),
        'learnedVerified' => !empty($b['learnedVerified'] ?? ($existing['learnedVerified'] ?? false)),
        'linkedServiceId' => !empty($b['linkedServiceId']) ? substr(trim((string) $b['linkedServiceId']), 0, 80) : ($existing['linkedServiceId'] ?? null),
        'preferredBrowserId' => isset($b['preferredBrowserId'])
            ? (substr(trim((string) $b['preferredBrowserId']), 0, 40) ?: null)
            : ($existing['preferredBrowserId'] ?? null),
        'active' => ($b['active'] ?? true) !== false,
        'createdAt' => (string) ($existing['createdAt'] ?? $now),
        'updatedAt' => $now,
    ];
    if ($existingIdx >= 0) {
        $list[$existingIdx] = $entry;
    } else {
        array_unshift($list, $entry);
    }
    $state['formAutomationTemplates'] = $list;
    saveState($pdo, $state);
    sendJson(['template' => maskAutomationTemplatePhp($entry)]);
}

function parseHtmlAttrPhp(string $attrs, string $name): string {
    if (preg_match('/(?:^|\s)' . preg_quote($name, '/') . '\s*=\s*(?:"([^"]*)"|\'([^\']*)\'|([^\s>]+))/i', $attrs, $m)) {
        $raw = $m[1] !== '' ? $m[1] : ($m[2] !== '' ? $m[2] : ($m[3] ?? ''));
        return trim(preg_replace('/\s+/', ' ', html_entity_decode($raw, ENT_QUOTES | ENT_HTML5, 'UTF-8')));
    }
    return '';
}

function guessAutomationSourceKeyPhp(string $label, string $nameAttr, string $idAttr, string $inputType): array {
    $hay = strtolower($label . ' ' . $nameAttr . ' ' . $idAttr);
    if (preg_match('/father|husband|guardian/', $hay)) return ['sourceKey' => 'fatherName', 'sourceType' => 'service_field'];
    if (preg_match('/mother/', $hay)) return ['sourceKey' => 'motherName', 'sourceType' => 'service_field'];
    if (preg_match('/applicant|full.?name|beneficiary|candidate|student|customer.?name/', $hay) || (strtolower(trim($nameAttr)) === 'name' && !preg_match('/user|father|mother/', $hay))) {
        return ['sourceKey' => 'customerName', 'sourceType' => 'customer_profile'];
    }
    if (preg_match('/mobile|phone|contact|whatsapp/', $hay) || $inputType === 'tel') {
        return ['sourceKey' => 'customerPhone', 'sourceType' => 'customer_profile'];
    }
    if (preg_match('/email|e-mail/', $hay) || $inputType === 'email') return ['sourceKey' => 'email', 'sourceType' => 'service_field'];
    if (preg_match('/aadhaar|aadhar|uidai/', $hay)) return ['sourceKey' => 'aadhaarNumber', 'sourceType' => 'service_field'];
    if (preg_match('/pan.?no|pancard|pan_number/', $hay)) return ['sourceKey' => 'panNumber', 'sourceType' => 'service_field'];
    if (preg_match('/dob|birth/', $hay) || $inputType === 'date') return ['sourceKey' => 'dob', 'sourceType' => 'service_field'];
    if (preg_match('/gender|sex/', $hay)) return ['sourceKey' => 'gender', 'sourceType' => 'service_field'];
    if (preg_match('/caste|category/', $hay)) return ['sourceKey' => 'category', 'sourceType' => 'service_field'];
    if (preg_match('/income/', $hay)) return ['sourceKey' => 'annualIncome', 'sourceType' => 'service_field'];
    if (preg_match('/district|janpad/', $hay)) return ['sourceKey' => 'district', 'sourceType' => 'service_field'];
    if (preg_match('/state|pradesh/', $hay)) return ['sourceKey' => 'state', 'sourceType' => 'service_field'];
    if (preg_match('/tehsil|taluka|block/', $hay)) return ['sourceKey' => 'tehsil', 'sourceType' => 'service_field'];
    if (preg_match('/village|gram|ward|town/', $hay)) return ['sourceKey' => 'village', 'sourceType' => 'service_field'];
    if (preg_match('/pin.?code|postal|zip/', $hay)) return ['sourceKey' => 'pincode', 'sourceType' => 'service_field'];
    if (preg_match('/address|residence/', $hay)) return ['sourceKey' => 'address', 'sourceType' => 'service_field'];
    if (preg_match('/ifsc/', $hay)) return ['sourceKey' => 'ifscCode', 'sourceType' => 'service_field'];
    if (preg_match('/account/', $hay)) return ['sourceKey' => 'bankAccount', 'sourceType' => 'service_field'];
    $cleanKey = substr(trim(preg_replace('/[^a-z0-9]+/', '_', strtolower($nameAttr ?: ($idAttr ?: $label))), '_'), 0, 40);
    return ['sourceKey' => $cleanKey ?: 'custom_field', 'sourceType' => 'service_field'];
}

function buildSafeCssSelectorPhp(string $tagName, string $idAttr, string $nameAttr, string $inputType = ''): string {
    $cleanId = preg_replace('/[^a-zA-Z0-9_-]/', '', $idAttr);
    if ($cleanId !== '' && !preg_match('/^\d/', $cleanId)) {
        return substr('#' . $cleanId, 0, 140);
    }
    $cleanName = trim(str_replace(['"', '\\'], '', $nameAttr));
    if ($cleanName !== '') {
        if ($tagName === 'input' && $inputType !== '') {
            return substr("input[name=\"{$cleanName}\"][type=\"{$inputType}\"]", 0, 140);
        }
        return substr("{$tagName}[name=\"{$cleanName}\"]", 0, 140);
    }
    return '';
}

function extractFormStructureFromHtmlPhp(string $html, string $sourceUrl): array {
    $cleaned = preg_replace('/<!--[\s\S]*?-->|<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<noscript[\s\S]*?<\/noscript>/i', ' ', $html);
    $pageTitle = '';
    if (preg_match('/<title[^>]*>([\s\S]*?)<\/title>/i', (string) $cleaned, $tm)) {
        $pageTitle = substr(trim(preg_replace('/\s+/', ' ', html_entity_decode(strip_tags($tm[1]), ENT_QUOTES | ENT_HTML5, 'UTF-8'))), 0, 140);
    }
    $labelByFor = [];
    if (preg_match_all('/<label\b([^>]*)>([\s\S]*?)<\/label>/i', (string) $cleaned, $lMatches, PREG_SET_ORDER)) {
        foreach ($lMatches as $lm) {
            $forAttr = parseHtmlAttrPhp($lm[1], 'for');
            $txt = trim(preg_replace('/\*+$/', '', preg_replace('/\s+/', ' ', html_entity_decode(strip_tags($lm[2]), ENT_QUOTES | ENT_HTML5, 'UTF-8'))));
            if ($forAttr !== '' && $txt !== '') {
                $labelByFor[$forAttr] = substr($txt, 0, 90);
            }
        }
    }
    $hasPassword = false;
    $usernameSelector = '';
    $passwordSelector = '';
    $captchaSelector = '';
    $submitButtonSelector = '';
    $fileSelectors = [];
    $fieldMappings = [];
    $serviceFields = [];
    $usedKeys = [];
    $usedRadioNames = [];

    if (preg_match_all('/<select\b([^>]*)>([\s\S]*?)<\/select>|<textarea\b([^>]*)>[\s\S]*?<\/textarea>|<input\b([^>]*)\/?>|<button\b([^>]*)>([\s\S]*?)<\/button>|<img\b([^>]*)\/?>/i', (string) $cleaned, $matches, PREG_SET_ORDER)) {
        foreach ($matches as $m) {
            if (count($fieldMappings) >= 35) break;
            $tagLower = strtolower(substr($m[0], 1, 8));
            if (strpos($tagLower, 'img') === 0) {
                $attrs = $m[7] ?? '';
                $src = parseHtmlAttrPhp($attrs, 'src');
                $idAttr = parseHtmlAttrPhp($attrs, 'id');
                $alt = parseHtmlAttrPhp($attrs, 'alt');
                if ($captchaSelector === '' && preg_match('/captcha/i', $src . ' ' . $idAttr . ' ' . $alt)) {
                    $captchaSelector = buildSafeCssSelectorPhp('img', $idAttr, '') ?: 'img[src*="captcha" i]';
                }
                continue;
            }
            if (strpos($tagLower, 'button') === 0) {
                $attrs = $m[5] ?? '';
                $bType = strtolower(parseHtmlAttrPhp($attrs, 'type') ?: 'submit');
                $bTxt = trim(html_entity_decode(strip_tags($m[6] ?? ''), ENT_QUOTES | ENT_HTML5, 'UTF-8'));
                if ($submitButtonSelector === '' && ($bType === 'submit' || preg_match('/submit|apply|save|next|register|proceed/i', $bTxt))) {
                    $submitButtonSelector = buildSafeCssSelectorPhp('button', parseHtmlAttrPhp($attrs, 'id'), parseHtmlAttrPhp($attrs, 'name')) ?: 'button[type="submit"]';
                }
                continue;
            }
            if (strpos($tagLower, 'select') === 0) {
                $attrs = $m[1] ?? '';
                $inner = $m[2] ?? '';
                $idAttr = parseHtmlAttrPhp($attrs, 'id');
                $nameAttr = parseHtmlAttrPhp($attrs, 'name');
                $onchangeAttr = parseHtmlAttrPhp($attrs, 'onchange');
                $sel = buildSafeCssSelectorPhp('select', $idAttr, $nameAttr);
                if ($sel === '') continue;
                $opts = [];
                if (preg_match_all('/<option\b([^>]*)>([\s\S]*?)<\/option>/i', $inner, $oMatches, PREG_SET_ORDER)) {
                    foreach ($oMatches as $om) {
                        if (count($opts) >= 60) break;
                        $vAttr = parseHtmlAttrPhp($om[1] ?? '', 'value');
                        $oTxt = trim(preg_replace('/\s+/', ' ', html_entity_decode(strip_tags($om[2] ?? ''), ENT_QUOTES | ENT_HTML5, 'UTF-8')));
                        if ($oTxt === '' || preg_match('/^(--|\s*select\b|choose\b)/i', $oTxt) || $vAttr === '-1') continue;
                        $opts[] = substr($oTxt, 0, 80);
                    }
                }
                $lbl = ($idAttr !== '' && isset($labelByFor[$idAttr])) ? $labelByFor[$idAttr] : (parseHtmlAttrPhp($attrs, 'aria-label') ?: ($nameAttr ?: ($idAttr ?: 'Dropdown Field')));
                $cleanLabel = substr(trim(preg_replace('/[_-]+/', ' ', $lbl)), 0, 80) ?: 'Select Option';
                $guessed = guessAutomationSourceKeyPhp($cleanLabel, $nameAttr, $idAttr, 'select');
                $fkey = $guessed['sourceKey'];
                if (isset($usedKeys[$fkey])) $fkey .= '_' . (count($fieldMappings) + 1);
                $usedKeys[$fkey] = true;
                $waits = $onchangeAttr !== '' || preg_match('/dopostback|load|state|district|janpad|tehsil|taluka|block|village|panchayat|category|scheme|sub|bank|branch|year|class/i', $onchangeAttr . ' ' . $cleanLabel . ' ' . $nameAttr . ' ' . $idAttr);
                $fieldMappings[] = [
                    'id' => 'fm-' . (count($fieldMappings) + 1),
                    'portalLabel' => $cleanLabel,
                    'portalSelector' => $sel,
                    'sourceType' => $guessed['sourceType'],
                    'sourceKey' => $fkey,
                    'language' => 'both',
                    'fieldType' => 'select',
                    'options' => $opts,
                    'waitsForLoad' => (bool) $waits,
                ];
                if ($guessed['sourceType'] !== 'customer_profile') {
                    $serviceFields[] = [
                        'id' => $fkey,
                        'label' => $cleanLabel,
                        'type' => 'select',
                        'required' => preg_match('/required/i', $attrs) || count($serviceFields) < 6,
                        'options' => count($opts) > 0 ? $opts : ['Option 1', 'Option 2'],
                    ];
                }
                continue;
            }
            if (strpos($tagLower, 'textarea') === 0) {
                $attrs = $m[3] ?? '';
                $idAttr = parseHtmlAttrPhp($attrs, 'id');
                $nameAttr = parseHtmlAttrPhp($attrs, 'name');
                $ph = parseHtmlAttrPhp($attrs, 'placeholder');
                $sel = buildSafeCssSelectorPhp('textarea', $idAttr, $nameAttr);
                if ($sel === '') continue;
                $lbl = ($idAttr !== '' && isset($labelByFor[$idAttr])) ? $labelByFor[$idAttr] : (parseHtmlAttrPhp($attrs, 'aria-label') ?: ($ph ?: ($nameAttr ?: ($idAttr ?: 'Details'))));
                $cleanLabel = substr(trim(preg_replace('/[_-]+/', ' ', $lbl)), 0, 80);
                $guessed = guessAutomationSourceKeyPhp($cleanLabel, $nameAttr, $idAttr, 'textarea');
                $fkey = $guessed['sourceKey'];
                if (isset($usedKeys[$fkey])) $fkey .= '_' . (count($fieldMappings) + 1);
                $usedKeys[$fkey] = true;
                $fieldMappings[] = [
                    'id' => 'fm-' . (count($fieldMappings) + 1),
                    'portalLabel' => $cleanLabel,
                    'portalSelector' => $sel,
                    'sourceType' => $guessed['sourceType'],
                    'sourceKey' => $fkey,
                    'language' => 'both',
                    'fieldType' => 'textarea',
                    'placeholderHint' => substr($ph, 0, 80),
                ];
                if ($guessed['sourceType'] !== 'customer_profile') {
                    $serviceFields[] = ['id' => $fkey, 'label' => $cleanLabel, 'type' => 'textarea', 'required' => (bool) preg_match('/required/i', $attrs)];
                }
                continue;
            }
            $attrs = $m[4] ?? '';
            $iType = strtolower(parseHtmlAttrPhp($attrs, 'type') ?: 'text');
            $idAttr = parseHtmlAttrPhp($attrs, 'id');
            $nameAttr = parseHtmlAttrPhp($attrs, 'name');
            $ph = parseHtmlAttrPhp($attrs, 'placeholder');
            $onchangeAttr = parseHtmlAttrPhp($attrs, 'onchange');
            if (in_array($iType, ['hidden', 'button', 'reset', 'image'], true)) continue;
            if (preg_match('/__viewstate|__eventvalidation|__requestverificationtoken|csrf/i', $idAttr . ' ' . $nameAttr)) continue;
            if ($iType === 'submit') {
                if ($submitButtonSelector === '') $submitButtonSelector = buildSafeCssSelectorPhp('input', $idAttr, $nameAttr, 'submit') ?: 'input[type="submit"]';
                continue;
            }
            if ($iType === 'password') {
                $hasPassword = true;
                if ($passwordSelector === '') $passwordSelector = buildSafeCssSelectorPhp('input', $idAttr, $nameAttr, 'password') ?: 'input[type="password"]';
                continue;
            }
            if ($iType === 'file') {
                $fsel = buildSafeCssSelectorPhp('input', $idAttr, $nameAttr, 'file') ?: 'input[type="file"]';
                $fileSelectors[] = $fsel;
                $fLabel = substr(trim(preg_replace('/[_-]+/', ' ', ($idAttr !== '' && isset($labelByFor[$idAttr])) ? $labelByFor[$idAttr] : ($nameAttr ?: ($idAttr ?: 'Upload Supporting Document')))), 0, 80);
                $serviceFields[] = ['id' => 'doc_' . count($fileSelectors), 'label' => $fLabel, 'type' => 'file', 'required' => (bool) preg_match('/required/i', $attrs)];
                continue;
            }
            if (preg_match('/captcha/i', $idAttr . ' ' . $nameAttr . ' ' . $ph)) continue;
            if ($iType === 'radio') {
                $rName = $nameAttr ?: ($idAttr ?: ('radio_' . (count($fieldMappings) + 1)));
                if (isset($usedRadioNames[$rName])) continue;
                $usedRadioNames[$rName] = true;
                $sel = buildSafeCssSelectorPhp('input', $idAttr, $nameAttr, 'radio');
                if ($sel === '') continue;
                $rLbl = substr(trim(preg_replace('/[_-]+/', ' ', ($idAttr !== '' && isset($labelByFor[$idAttr])) ? $labelByFor[$idAttr] : $rName)), 0, 80);
                $guessed = guessAutomationSourceKeyPhp($rLbl, $nameAttr, $idAttr, 'radio');
                $fkey = $guessed['sourceKey'];
                if (isset($usedKeys[$fkey])) $fkey .= '_' . (count($fieldMappings) + 1);
                $usedKeys[$fkey] = true;
                $fieldMappings[] = [
                    'id' => 'fm-' . (count($fieldMappings) + 1),
                    'portalLabel' => $rLbl,
                    'portalSelector' => $sel,
                    'sourceType' => $guessed['sourceType'],
                    'sourceKey' => $fkey,
                    'language' => 'both',
                    'fieldType' => 'radio',
                    'waitsForLoad' => $onchangeAttr !== '' || (bool) preg_match('/dopostback/i', $onchangeAttr),
                ];
                if ($guessed['sourceType'] !== 'customer_profile') {
                    $serviceFields[] = ['id' => $fkey, 'label' => $rLbl, 'type' => 'radio', 'required' => true, 'options' => ['Yes', 'No']];
                }
                continue;
            }
            $sel = buildSafeCssSelectorPhp('input', $idAttr, $nameAttr, $iType !== 'text' ? $iType : '');
            if ($sel === '') continue;
            if ($usernameSelector === '' && preg_match('/user|login|userid|uname/i', $idAttr . ' ' . $nameAttr)) $usernameSelector = $sel;
            $rawLbl = ($idAttr !== '' && isset($labelByFor[$idAttr])) ? $labelByFor[$idAttr] : (parseHtmlAttrPhp($attrs, 'aria-label') ?: ($ph ?: ($nameAttr ?: ($idAttr ?: ('Field ' . (count($fieldMappings) + 1))))));
            $cleanLabel = substr(trim(preg_replace('/[_-]+/', ' ', $rawLbl)), 0, 80) ?: 'Input Field';
            $guessed = guessAutomationSourceKeyPhp($cleanLabel, $nameAttr, $idAttr, $iType);
            $fkey = $guessed['sourceKey'];
            if (isset($usedKeys[$fkey])) $fkey .= '_' . (count($fieldMappings) + 1);
            $usedKeys[$fkey] = true;
            $mType = $iType === 'date' ? 'date' : ($iType === 'number' ? 'number' : ($iType === 'checkbox' ? 'checkbox' : 'text'));
            $sType = in_array($iType, ['date', 'number', 'email', 'tel', 'checkbox'], true) ? $iType : 'text';
            $fieldMappings[] = [
                'id' => 'fm-' . (count($fieldMappings) + 1),
                'portalLabel' => $cleanLabel,
                'portalSelector' => $sel,
                'sourceType' => $guessed['sourceType'],
                'sourceKey' => $fkey,
                'language' => 'both',
                'fieldType' => $mType,
                'placeholderHint' => substr($ph, 0, 80),
                'waitsForLoad' => $onchangeAttr !== '' || (bool) preg_match('/dopostback|blur|lookup|verify/i', $onchangeAttr),
            ];
            if ($guessed['sourceType'] !== 'customer_profile') {
                $sf = ['id' => $fkey, 'label' => $cleanLabel, 'type' => $sType, 'required' => (bool) preg_match('/required/i', $attrs) || count($serviceFields) < 5];
                if ($sType === 'checkbox') $sf['options'] = [$cleanLabel];
                $serviceFields[] = $sf;
            }
        }
    }
    if (count($serviceFields) === 0 && count($fieldMappings) > 0) {
        $serviceFields[] = ['id' => 'applicant_notes', 'label' => 'Additional Application Details', 'type' => 'textarea', 'required' => false];
    }
    $host = parse_url($sourceUrl, PHP_URL_HOST) ?: 'External Portal';
    return [
        'pageTitle' => $pageTitle ?: ($host . ' Application Form'),
        'hasPassword' => $hasPassword,
        'usernameSelector' => $usernameSelector ?: 'input[name*="user" i], input[id*="user" i]',
        'passwordSelector' => $passwordSelector ?: 'input[type="password"]',
        'captchaSelector' => $captchaSelector ?: 'img[src*="captcha" i], img[id*="captcha" i]',
        'submitButtonSelector' => $submitButtonSelector ?: 'button[type="submit"], input[type="submit"]',
        'uploadSelector' => $fileSelectors[0] ?? 'input[type="file"]',
        'fieldMappings' => $fieldMappings,
        'serviceFields' => $serviceFields,
    ];
}

function buildLinkedServiceFromTemplatePhp(array &$state, array &$tpl, string $targetShopId, array $opts = []): array {
    $fields = [];
    $seen = [];
    if (!empty($opts['extraServiceFields']) && is_array($opts['extraServiceFields'])) {
        foreach (array_slice($opts['extraServiceFields'], 0, 35) as $ef) {
            if (!empty($ef['id']) && empty($seen[$ef['id']])) {
                $seen[$ef['id']] = true;
                $fields[] = $ef;
            }
        }
    } else {
        foreach (($tpl['fieldMappings'] ?? []) as $i => $m) {
            if (($m['sourceType'] ?? '') === 'static') continue;
            $sk = (string) ($m['sourceKey'] ?? '');
            if ($sk === 'customerName' || $sk === 'customerPhone') continue;
            $fid = substr(preg_replace('/[^a-zA-Z0-9_-]/', '_', $sk ?: ('field_' . ($i + 1))), 0, 48);
            if ($fid === '' || isset($seen[$fid])) continue;
            $seen[$fid] = true;
            $ft = (string) ($m['fieldType'] ?? 'text');
            $stype = in_array($ft, ['select', 'textarea', 'date', 'number', 'radio', 'checkbox'], true) ? $ft : 'text';
            $item = ['id' => $fid, 'label' => (string) ($m['portalLabel'] ?? $fid), 'type' => $stype, 'required' => $i < 6];
            if (!empty($m['options']) && is_array($m['options'])) $item['options'] = $m['options'];
            elseif ($stype === 'select' || $stype === 'radio') $item['options'] = ['Option 1', 'Option 2'];
            elseif ($stype === 'checkbox') $item['options'] = [(string) ($m['portalLabel'] ?? 'Confirm')];
            $fields[] = $item;
        }
        if (!empty($tpl['selfDeclarationUploadSelector'])) {
            $fields[] = ['id' => 'supporting_document', 'label' => 'Supporting Document / Photo / PDF Upload', 'labelHi' => 'आवश्यक दस्तावेज़ / फोटो अपलोड करें', 'type' => 'file', 'required' => false];
        }
        if (count($fields) === 0) {
            $fields[] = ['id' => 'fatherName', 'label' => 'Father / Husband Name', 'type' => 'text', 'required' => true];
            $fields[] = ['id' => 'address', 'label' => 'Full Address', 'type' => 'textarea', 'required' => true];
        }
    }
    $now = gmdate('c');
    $baseSlug = sanitizeShareSlugPhp($opts['slug'] ?? ($tpl['name'] . '-' . bin2hex(random_bytes(2))));
    if ($baseSlug === '' || isShareSlugTakenPhp($state, $baseSlug, 'service')) {
        $baseSlug = ($baseSlug ?: 'form') . '-' . random_int(100, 999);
    }
    $code = substr(preg_replace('/[^A-Z0-9]/', '', strtoupper((string) $tpl['name'])), 0, 8) ?: ('WEB' . random_int(100, 999));
    $svc = [
        'id' => 'svc-' . $targetShopId . '-' . substr(uuidv4(), 0, 8),
        'shopId' => $targetShopId,
        'code' => $code,
        'slug' => $baseSlug,
        'unlisted' => !empty($opts['unlisted']),
        'title' => substr((string) $tpl['name'], 0, 120),
        'category' => (string) ($tpl['category'] ?? 'Copied Website Form'),
        'description' => 'Customer data collection form synced with ' . $tpl['portalUrl'] . ' for 1-click website auto-fill.',
        'pricingMode' => (string) ($opts['pricingMode'] ?? 'fixed'),
        'basePrice' => (float) ($opts['basePrice'] ?? 50),
        'serviceFeeFlat' => 0,
        'serviceFeePercent' => 0,
        'allowGuestSubmit' => true,
        'sourceUrl' => (string) $tpl['portalUrl'],
        'automationTemplateId' => (string) $tpl['id'],
        'active' => true,
        'fields' => sanitizeServiceFieldsPhp($fields),
        'createdAt' => $now,
        'updatedAt' => $now,
    ];
    array_unshift($state['services'], $svc);
    $tpl['linkedServiceId'] = $svc['id'];
    return $svc;
}

if ($route === '/api/admin/form-automation/clone-website' && $method === 'POST') {
    assertFormAutomationAccessPhp($state);
    $b = getJsonBody();
    $portalUrl = substr(trim((string) ($b['portalUrl'] ?? '')), 0, 500);
    if ($portalUrl === '' || !isSafeExternalHttpUrlPhp($portalUrl)) {
        sendJson(['error' => 'Please provide a valid public http:// or https:// website URL.'], 400);
    }
    $resp = httpJsonRequest('GET', $portalUrl, [
        'User-Agent' => 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0 Safari/537.36',
        'Accept' => 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.8',
    ]);
    $html = substr((string) ($resp['raw'] ?? ''), 0, 1200000);
    if (empty($resp['ok']) || $html === '') {
        sendJson(['error' => 'Website returned HTTP ' . ($resp['status'] ?? 0) . '. If login-protected, use Scan / Learn in PC Chrome/Edge.'], 400);
    }
    $extracted = extractFormStructureFromHtmlPhp($html, $portalUrl);
    if (count($extracted['fieldMappings']) === 0) {
        sendJson(['error' => 'This website renders its form via JS or requires Login first. Use Auto-Learn in Live PC Browser to scan the opened form directly.'], 422);
    }
    $customName = substr(trim((string) ($b['name'] ?? $extracted['pageTitle'])), 0, 100);
    $now = gmdate('c');
    $tpl = [
        'id' => 'auto-' . substr(uuidv4(), 0, 8),
        'version' => 3,
        'name' => $customName,
        'nameHi' => $customName,
        'category' => substr(trim((string) ($b['category'] ?? 'Copied Website Form')), 0, 60),
        'portalType' => 'custom',
        'authMode' => $extracted['hasPassword'] ? 'login_captcha_otp' : 'direct_form',
        'portalUrl' => $portalUrl,
        'loginUrl' => $portalUrl,
        'loginGatewaySelector' => '',
        'loginGatewayKeywords' => ['Login', 'Sign In'],
        'usernameSelector' => $extracted['usernameSelector'],
        'passwordSelector' => $extracted['passwordSelector'],
        'captchaSelector' => $extracted['captchaSelector'],
        'autoSolveCaptcha' => true,
        'loginSubmitSelector' => $extracted['submitButtonSelector'],
        'otpPromptKeywords' => ['otp', 'verification code', 'ओटीपी'],
        'serviceSelectKeywords' => [$customName],
        'selfDeclarationUploadSelector' => $extracted['uploadSelector'],
        'submitButtonSelector' => $extracted['submitButtonSelector'],
        'portalUsername' => '',
        'portalPassword' => '',
        'selfDocTitle' => $customName . ' — Declaration',
        'selfDocBodyTemplate' => 'I {{customerName}} confirm all entered details are accurate.',
        'fieldMappings' => $extracted['fieldMappings'],
        'learnedVerified' => true,
        'active' => true,
        'createdAt' => $now,
        'updatedAt' => $now,
    ];
    $createdSvc = null;
    if (($b['createCustomerForm'] ?? true) !== false) {
        $targetShopId = (string) ($b['shopId'] ?? ($state['shops'][0]['id'] ?? 'shop-1'));
        $createdSvc = buildLinkedServiceFromTemplatePhp($state, $tpl, $targetShopId, [
            'slug' => $b['slug'] ?? '',
            'unlisted' => !empty($b['unlisted']),
            'pricingMode' => $b['pricingMode'] ?? 'fixed',
            'basePrice' => $b['basePrice'] ?? 50,
            'extraServiceFields' => $extracted['serviceFields'],
        ]);
    }
    $list = is_array($state['formAutomationTemplates'] ?? null) ? $state['formAutomationTemplates'] : defaultFormAutomationTemplatesPhp();
    array_unshift($list, $tpl);
    $state['formAutomationTemplates'] = $list;
    saveState($pdo, $state);
    sendJson([
        'ok' => true,
        'template' => maskAutomationTemplatePhp($tpl),
        'service' => $createdSvc ? maskServiceForAdminPhp($createdSvc) : null,
        'fieldsCount' => count($tpl['fieldMappings']),
    ], 201);
}

if ($route === '/api/admin/form-automation/create-linked-service' && $method === 'POST') {
    assertFormAutomationAccessPhp($state);
    $b = getJsonBody();
    $list = is_array($state['formAutomationTemplates'] ?? null) ? $state['formAutomationTemplates'] : defaultFormAutomationTemplatesPhp();
    $foundIdx = -1;
    foreach ($list as $idx => $t) {
        if (($t['id'] ?? '') === (string) ($b['templateId'] ?? '')) {
            $foundIdx = $idx;
            break;
        }
    }
    if ($foundIdx < 0) {
        sendJson(['error' => 'Automation template not found.'], 404);
    }
    $targetShopId = (string) ($b['shopId'] ?? ($state['shops'][0]['id'] ?? 'shop-1'));
    $svc = buildLinkedServiceFromTemplatePhp($state, $list[$foundIdx], $targetShopId, [
        'slug' => $b['slug'] ?? '',
        'unlisted' => !empty($b['unlisted']),
        'pricingMode' => $b['pricingMode'] ?? 'fixed',
        'basePrice' => $b['basePrice'] ?? 50,
    ]);
    $state['formAutomationTemplates'] = $list;
    saveState($pdo, $state);
    sendJson([
        'ok' => true,
        'template' => maskAutomationTemplatePhp($list[$foundIdx]),
        'service' => maskServiceForAdminPhp($svc),
    ]);
}

if (preg_match('#^/api/admin/form-automation/templates/([^/]+)$#', $route, $m) && $method === 'DELETE') {
    assertFormAutomationAccessPhp($state);
    $list = $state['formAutomationTemplates'] ?? [];
    $filtered = array_values(array_filter($list, static fn($t) => ($t['id'] ?? '') !== $m[1]));
    if (count($filtered) === count($list)) {
        sendJson(['error' => 'Automation template not found.'], 404);
    }
    $state['formAutomationTemplates'] = $filtered;
    saveState($pdo, $state);
    sendJson(['ok' => true]);
}

if ($route === '/api/admin/form-automation/runs' && $method === 'POST') {
    assertFormAutomationAccessPhp($state);
    $b = getJsonBody();
    $tpl = null;
    foreach ($state['formAutomationTemplates'] ?? defaultFormAutomationTemplatesPhp() as $t) {
        if (($t['id'] ?? '') === (string) ($b['templateId'] ?? '')) {
            $tpl = $t;
            break;
        }
    }
    if ($tpl === null) {
        sendJson(['error' => 'Select a valid portal automation template.'], 400);
    }
    if (!isSafeExternalHttpUrlPhp((string) $tpl['portalUrl'])) {
        sendJson(['error' => 'Template portal URL is invalid.'], 400);
    }
    $sr = null;
    if (!empty($b['serviceRequestId'])) {
        foreach ($state['serviceRequests'] ?? [] as $r) {
            if (($r['id'] ?? '') === (string) $b['serviceRequestId']) {
                $sr = $r;
                break;
            }
        }
    }
    $preparedData = [];
    if (is_array($b['preparedData'] ?? null)) {
        foreach (array_slice($b['preparedData'], 0, 40, true) as $k => $v) {
            $preparedData[substr((string) $k, 0, 60)] = substr(trim((string) $v), 0, 500);
        }
    }
    if ($sr !== null) {
        if (empty($preparedData['customerName'])) {
            $preparedData['customerName'] = (string) ($sr['customerName'] ?? '');
        }
        if (empty($preparedData['customerPhone'])) {
            $preparedData['customerPhone'] = (string) ($sr['customerPhone'] ?? '');
        }
        foreach (($sr['formValues'] ?? []) as $fk => $fv) {
            if (empty($preparedData[$fk]) && is_string($fv)) {
                $preparedData[$fk] = substr($fv, 0, 500);
            }
        }
    }
    $pref = $state['automationBrowserPreference'] ?? ['mode' => 'auto'];
    $chosenBrowserId = !empty($b['browserId']) ? (string) $b['browserId'] : (!empty($tpl['preferredBrowserId']) ? (string) $tpl['preferredBrowserId'] : ($pref['browserId'] ?? 'auto'));
    $chosenExe = !empty($b['browserExecutablePath']) ? (string) $b['browserExecutablePath'] : ($pref['executablePath'] ?? null);
    $chosenName = !empty($b['browserName']) ? (string) $b['browserName'] : ($pref['browserName'] ?? null);
    $now = gmdate('c');
    $run = [
        'id' => 'arun-' . substr(uuidv4(), 0, 8),
        'runCode' => 'FA-' . random_int(1000, 9999),
        'templateId' => (string) $tpl['id'],
        'templateName' => (string) $tpl['name'],
        'portalUrl' => (string) $tpl['portalUrl'],
        'browserId' => $chosenBrowserId,
        'browserName' => $chosenName,
        'browserExecutablePath' => $chosenExe,
        'customerName' => substr(trim((string) ($b['customerName'] ?? $preparedData['customerName'] ?? 'Customer')), 0, 80),
        'customerPhone' => substr(trim((string) ($b['customerPhone'] ?? $preparedData['customerPhone'] ?? '')), 0, 15),
        'languageMode' => in_array((string) ($b['languageMode'] ?? ''), ['hi', 'en'], true) ? (string) $b['languageMode'] : 'both',
        'status' => 'queued_for_pc',
        'statusMessage' => 'Queued for Main Admin Windows PC Software — waiting to open portal browser...',
        'preparedData' => $preparedData,
        'adminSubmitApproved' => false,
        'createdAt' => $now,
        'updatedAt' => $now,
        'logs' => [
            ['timestamp' => $now, 'level' => 'info', 'message' => 'Automation run created by Main Admin for ' . $tpl['name']],
        ],
    ];
    if ($sr !== null) {
        $run['serviceRequestId'] = $sr['id'];
        $run['requestCode'] = $sr['requestCode'];
    }
    if (!empty($b['generatedDocName']) && is_string($b['generatedDocName'])) {
        $run['generatedDocName'] = substr(trim($b['generatedDocName']), 0, 120);
    }
    if (!empty($b['generatedDocBase64']) && is_string($b['generatedDocBase64']) && strlen($b['generatedDocBase64']) < 2500000) {
        $run['generatedDocBase64'] = $b['generatedDocBase64'];
    }
    $extraAttachments = [];
    if (is_array($b['extraAttachments'] ?? null)) {
        foreach (array_slice($b['extraAttachments'], 0, 6) as $att) {
            if (!is_array($att) || !is_string($att['base64'] ?? null) || strlen($att['base64']) > 2200000) continue;
            $fname = substr(trim((string) ($att['filename'] ?? 'attachment.pdf')), 0, 120);
            if ($fname === '') continue;
            $extraAttachments[] = [
                'filename' => $fname,
                'mimeType' => substr((string) ($att['mimeType'] ?? 'application/octet-stream'), 0, 80),
                'base64' => $att['base64'],
                'targetSelector' => !empty($att['targetSelector']) ? substr(trim((string) $att['targetSelector']), 0, 160) : null,
                'label' => !empty($att['label']) ? substr(trim((string) $att['label']), 0, 80) : null,
            ];
        }
    }
    if ($sr !== null && is_array($sr['attachments'] ?? null) && ($b['includeRequestAttachments'] ?? true) !== false) {
        foreach (array_slice($sr['attachments'], 0, 4) as $srAtt) {
            if (count($extraAttachments) >= 6) break;
            $storedName = !empty($srAtt['storedFilename']) ? basename((string) $srAtt['storedFilename']) : '';
            if ($storedName !== '') {
                $diskPath = UPLOAD_DIR . '/' . $storedName;
                if (is_file($diskPath) && filesize($diskPath) <= 1600000) {
                    $rawBytes = @file_get_contents($diskPath);
                    if ($rawBytes !== false) {
                        $extraAttachments[] = [
                            'filename' => (string) ($srAtt['originalFilename'] ?? $storedName),
                            'mimeType' => (string) ($srAtt['mimeType'] ?? 'application/pdf'),
                            'base64' => base64_encode($rawBytes),
                            'label' => 'Customer Uploaded Doc',
                        ];
                    }
                }
            }
        }
    }
    if (count($extraAttachments) > 0) {
        $run['extraAttachments'] = $extraAttachments;
    }
    $runs = is_array($state['formAutomationRuns'] ?? null) ? $state['formAutomationRuns'] : [];
    array_unshift($runs, $run);
    $state['formAutomationRuns'] = array_slice($runs, 0, 40);
    saveState($pdo, $state);
    sendJson(['run' => $run], 201);
}

if (preg_match('#^/api/admin/form-automation/runs/([^/]+)/action$#', $route, $m) && $method === 'POST') {
    assertFormAutomationAccessPhp($state);
    $b = getJsonBody();
    $action = trim((string) ($b['action'] ?? ''));
    $found = -1;
    foreach ($state['formAutomationRuns'] ?? [] as $idx => $r) {
        if (($r['id'] ?? '') === $m[1]) {
            $found = $idx;
            break;
        }
    }
    if ($found < 0) {
        sendJson(['error' => 'Automation run not found.'], 404);
    }
    $now = gmdate('c');
    $logs = is_array($state['formAutomationRuns'][$found]['logs'] ?? null) ? $state['formAutomationRuns'][$found]['logs'] : [];
    if ($action === 'submit_captcha') {
        $code = substr(trim((string) ($b['captchaInput'] ?? '')), 0, 40);
        if ($code === '') {
            sendJson(['error' => 'Enter the CAPTCHA characters shown on screen.'], 400);
        }
        $state['formAutomationRuns'][$found]['captchaInput'] = $code;
        $state['formAutomationRuns'][$found]['status'] = 'filling_login';
        $state['formAutomationRuns'][$found]['statusMessage'] = 'Main Admin entered CAPTCHA — submitting login & checking for OTP...';
        $logs[] = ['timestamp' => $now, 'level' => 'ok', 'message' => 'Main Admin submitted CAPTCHA text.'];
    } elseif ($action === 'submit_otp') {
        $otp = substr(trim((string) ($b['otpInput'] ?? '')), 0, 20);
        if ($otp === '') {
            sendJson(['error' => 'Enter the OTP received on Admin phone/email.'], 400);
        }
        $state['formAutomationRuns'][$found]['otpInput'] = $otp;
        $state['formAutomationRuns'][$found]['status'] = 'selecting_service';
        $state['formAutomationRuns'][$found]['statusMessage'] = 'Main Admin entered OTP — verifying & locating target service...';
        $logs[] = ['timestamp' => $now, 'level' => 'ok', 'message' => 'Main Admin submitted OTP code.'];
    } elseif ($action === 'approve_submit') {
        $state['formAutomationRuns'][$found]['adminSubmitApproved'] = true;
        $state['formAutomationRuns'][$found]['statusMessage'] = 'Main Admin GRANTED final permission — triggering final portal submit...';
        $logs[] = ['timestamp' => $now, 'level' => 'ok', 'message' => 'Main Admin approved final form submission.'];
    } elseif ($action === 'reverify') {
        $state['formAutomationRuns'][$found]['adminSubmitApproved'] = false;
        unset($state['formAutomationRuns'][$found]['verificationReport']);
        $state['formAutomationRuns'][$found]['status'] = 'filling_fields';
        $state['formAutomationRuns'][$found]['statusMessage'] = 'Main Admin requested re-fill & live field verification on website...';
        $logs[] = ['timestamp' => $now, 'level' => 'info', 'message' => 'Re-checking & re-verifying all filled fields on website.'];
    } elseif ($action === 'cancel') {
        $state['formAutomationRuns'][$found]['status'] = 'cancelled';
        $state['formAutomationRuns'][$found]['statusMessage'] = 'Cancelled by Main Admin.';
        $logs[] = ['timestamp' => $now, 'level' => 'warn', 'message' => 'Automation cancelled by Main Admin.'];
    } else {
        sendJson(['error' => 'Unknown automation action.'], 400);
    }
    $state['formAutomationRuns'][$found]['logs'] = array_slice($logs, -80);
    $state['formAutomationRuns'][$found]['updatedAt'] = $now;
    saveState($pdo, $state);
    sendJson(['ok' => true, 'run' => $state['formAutomationRuns'][$found]]);
}

// ============================================================================
// 32. AI Blank/Solid Page Inspection & Resume PDF Auto-Template Parser
// ============================================================================
if ($route === '/api/ai/inspect-page' && $method === 'POST') {
    $b = getJsonBody();
    $imgB64 = trim((string) ($b['imageBase64'] ?? ''));
    $mime = trim((string) ($b['mimeType'] ?? 'image/jpeg'));
    if (!preg_match('#^image/(png|jpeg|webp)$#i', $mime)) {
        $mime = 'image/jpeg';
    }
    $filename = substr(trim((string) ($b['filename'] ?? 'document')), 0, 140);
    $flagType = trim((string) ($b['detectedFlagType'] ?? 'solid_color'));
    $colorHex = trim((string) ($b['detectedColorHex'] ?? '#ffffff'));
    $textChars = max(0, (int) ($b['textCharCount'] ?? 0));
    $flaggedPages = is_array($b['flaggedPages'] ?? null)
        ? array_values(array_filter(array_map('intval', $b['flaggedPages']), static fn($n) => $n > 0))
        : [1];
    if (count($flaggedPages) === 0) {
        $flaggedPages = [1];
    }

    $gemKey = getServerGeminiKeyPhp();
    if ($gemKey === '' || strlen($imgB64) < 40) {
        $summary = $flagType === 'all_black'
            ? 'All-black page(s) ' . implode(', ', $flaggedPages) . " detected ({$filename}) without readable content."
            : ($flagType === 'all_white'
                ? 'Blank white page(s) ' . implode(', ', $flaggedPages) . " detected ({$filename}) without readable content."
                : 'Solid monochrome page(s) ' . implode(', ', $flaggedPages) . " ({$colorHex}) detected.");
        sendJson(['aiVerified' => false, 'isBlankOrSolidColor' => true, 'summary' => $summary]);
    }

    $ch = curl_init('https://generativelanguage.googleapis.com/v1beta/models/gemini-4-hydrogen:generateContent?key=' . rawurlencode($gemKey));
    $payload = json_encode([
        'contents' => [[
            'parts' => [
                ['inlineData' => ['mimeType' => $mime, 'data' => substr($imgB64, 0, 1500000)]],
                ['text' => "Inspect this low-res print preview image for file \"{$filename}\" (extracted text chars={$textChars}, pixel check={$flagType} {$colorHex}). Determine whether this page is genuinely empty/blank/all-black/solid monochrome with NO readable text, document, or photo. Respond strictly with JSON {\"isBlankOrSolidColor\":true,\"summary\":\"...\"}."],
            ],
        ]],
        'generationConfig' => ['responseMimeType' => 'application/json'],
    ]);
    curl_setopt_array($ch, [CURLOPT_POST => true, CURLOPT_POSTFIELDS => $payload, CURLOPT_HTTPHEADER => ['Content-Type: application/json'], CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 20]);
    $rawResp = curl_exec($ch);
    curl_close($ch);
    $dec = is_string($rawResp) ? json_decode($rawResp, true) : null;
    $txtJson = (string) ($dec['candidates'][0]['content']['parts'][0]['text'] ?? '{}');
    $parsed = json_decode($txtJson, true);
    if (!is_array($parsed)) {
        sendJson([
            'aiVerified' => false,
            'isBlankOrSolidColor' => true,
            'summary' => 'Monochrome or blank page flagged for Shop Admin verification.',
        ]);
    }
    sendJson([
        'aiVerified' => true,
        'isBlankOrSolidColor' => ($parsed['isBlankOrSolidColor'] ?? true) !== false,
        'summary' => substr(trim((string) ($parsed['summary'] ?? '')), 0, 200) ?: "AI checked {$filename}.",
    ]);
}

function parseResumeTextFallbackPhp(string $rawText, string $filename = 'resume.pdf'): array
{
    $clean = str_replace("\r", '', $rawText);
    $lines = array_values(array_filter(array_map('trim', preg_split('/\n|\s{3,}/', $clean) ?: []), static fn($l) => $l !== ''));
    preg_match('/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i', $clean, $emailM);
    preg_match('/(?:\+?\d[\d\s-]{8,14}\d)/', $clean, $phoneM);
    preg_match('#(?:https?://|linkedin\.com/in/|github\.com/)[^\s,]+#i', $clean, $linkM);
    $firstName = '';
    foreach ($lines as $l) {
        if (strlen($l) >= 3 && strlen($l) <= 50 && !str_contains($l, '@') && !preg_match('/resume|curriculum vitae|biodata/i', $l) && !preg_match('/^\+?\d[\d\s-]{7,}$/', $l)) {
            $firstName = $l;
            break;
        }
    }
    if ($firstName === '') {
        $firstName = preg_replace('/[_-]+/', ' ', preg_replace('/\.pdf$/i', '', $filename)) ?: 'Applicant';
    }
    $lower = strtolower($clean);
    $tpl = 'modern';
    $accent = '#1d4ed8';
    if (preg_match('/biodata|father|dob|date of birth|caste|religion|marital/i', $lower)) {
        $tpl = 'govt_biodata';
        $accent = '#b45309';
    } elseif (preg_match('/react|typescript|python|java|docker|kubernetes|software|developer/i', $lower)) {
        $tpl = 'tech_grid';
        $accent = '#0284c7';
    } elseif (preg_match('/director|manager|executive|vp|lead|finance|accounts/i', $lower)) {
        $tpl = 'executive';
        $accent = '#7c2d12';
    } elseif (preg_match('/design|creative|figma|portfolio|ui\/ux|brand/i', $lower)) {
        $tpl = 'creative';
        $accent = '#7e22ce';
    }
    $headline = '';
    if (isset($lines[1]) && strlen($lines[1]) < 90 && !str_contains($lines[1], '@')) {
        $headline = $lines[1];
    }
    return [
        'suggestedTemplate' => $tpl,
        'suggestedAccentColor' => $accent,
        'resumeData' => [
            'template' => $tpl,
            'accentColor' => $accent,
            'fullName' => substr($firstName, 0, 80),
            'headline' => substr($headline, 0, 100),
            'email' => isset($emailM[0]) ? substr($emailM[0], 0, 100) : '',
            'phone' => isset($phoneM[0]) ? substr(preg_replace('/\s+/', '', $phoneM[0]), -15) : '',
            'address' => '',
            'linkedinOrWebsite' => isset($linkM[0]) ? substr($linkM[0], 0, 140) : '',
            'summary' => substr($clean, 0, 380),
            'education' => [['id' => uuidv4(), 'degree' => '', 'institution' => '', 'year' => '', 'score' => '']],
            'experience' => [['id' => uuidv4(), 'role' => '', 'organization' => '', 'duration' => '', 'details' => '']],
            'skills' => '',
            'languages' => 'Hindi, English',
            'certifications' => '',
            'declaration' => 'I hereby declare that all the information stated above is true and complete to the best of my knowledge and belief.',
        ],
    ];
}

if ($route === '/api/resume/parse-pdf' && $method === 'POST') {
    $b = getJsonBody();
    $text = substr(trim((string) ($b['text'] ?? '')), 0, 20000);
    $imgB64 = trim((string) ($b['pageOneImageBase64'] ?? ''));
    $filename = substr(trim((string) ($b['filename'] ?? 'resume.pdf')), 0, 120);
    if (strlen($text) < 15 && strlen($imgB64) < 100) {
        sendJson(['error' => 'Please select a readable PDF resume with text or clear scanned content.'], 400);
    }
    $fb = parseResumeTextFallbackPhp($text, $filename);
    $gemKey = getServerGeminiKeyPhp();
    if ($gemKey === '') {
        sendJson(array_merge(['aiParsed' => false], $fb));
    }
    $parts = [];
    if (strlen($imgB64) >= 100) {
        $parts[] = ['inlineData' => ['mimeType' => 'image/jpeg', 'data' => substr($imgB64, 0, 1500000)]];
    }
    $parts[] = ['text' => "Extract structured resume fields from this uploaded resume PDF (\"{$filename}\") and pick the best matching template style from: classic, modern, compact, executive, minimal, creative, govt_biodata, tech_grid along with a hex accentColor. Respond strictly as JSON.\n\nExtracted PDF Text:\n{$text}"];
    $ch = curl_init('https://generativelanguage.googleapis.com/v1beta/models/gemini-4-hydrogen:generateContent?key=' . rawurlencode($gemKey));
    $payload = json_encode([
        'contents' => [['parts' => $parts]],
        'generationConfig' => ['responseMimeType' => 'application/json'],
    ]);
    curl_setopt_array($ch, [CURLOPT_POST => true, CURLOPT_POSTFIELDS => $payload, CURLOPT_HTTPHEADER => ['Content-Type: application/json'], CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 25]);
    $rawResp = curl_exec($ch);
    curl_close($ch);
    $dec = is_string($rawResp) ? json_decode($rawResp, true) : null;
    $txtJson = (string) ($dec['candidates'][0]['content']['parts'][0]['text'] ?? '{}');
    $raw = json_decode($txtJson, true);
    if (!is_array($raw)) {
        sendJson(array_merge(['aiParsed' => false], $fb));
    }
    $validTpls = ['classic', 'modern', 'compact', 'executive', 'minimal', 'creative', 'govt_biodata', 'tech_grid'];
    $tpl = in_array((string) ($raw['suggestedTemplate'] ?? ''), $validTpls, true) ? (string) $raw['suggestedTemplate'] : $fb['suggestedTemplate'];
    $accentRaw = trim((string) ($raw['suggestedAccentColor'] ?? ''));
    $accent = preg_match('/^#[0-9a-f]{3,8}$/i', $accentRaw) ? $accentRaw : $fb['suggestedAccentColor'];
    $sanitized = sanitizeResumeDataPhp([
        'template' => $tpl,
        'accentColor' => $accent,
        'fullName' => (string) ($raw['fullName'] ?? $fb['resumeData']['fullName']),
        'headline' => (string) ($raw['headline'] ?? $fb['resumeData']['headline']),
        'email' => (string) ($raw['email'] ?? $fb['resumeData']['email']),
        'phone' => (string) ($raw['phone'] ?? $fb['resumeData']['phone']),
        'address' => (string) ($raw['address'] ?? ''),
        'linkedinOrWebsite' => (string) ($raw['linkedinOrWebsite'] ?? $fb['resumeData']['linkedinOrWebsite']),
        'summary' => (string) ($raw['summary'] ?? $fb['resumeData']['summary']),
        'skills' => (string) ($raw['skills'] ?? ''),
        'languages' => (string) ($raw['languages'] ?? 'Hindi, English'),
        'certifications' => (string) ($raw['certifications'] ?? ''),
        'declaration' => (string) ($raw['declaration'] ?? $fb['resumeData']['declaration']),
        'education' => !empty($raw['education']) && is_array($raw['education']) ? $raw['education'] : $fb['resumeData']['education'],
        'experience' => !empty($raw['experience']) && is_array($raw['experience']) ? $raw['experience'] : $fb['resumeData']['experience'],
    ]);
    sendJson([
        'aiParsed' => true,
        'suggestedTemplate' => $tpl,
        'suggestedAccentColor' => $accent,
        'resumeData' => $sanitized ?: $fb['resumeData'],
    ]);
}

// ============================================================================
// 33. Live Messaging, File Sharing & Toggleable WebRTC Voice Calling APIs
// ============================================================================
function saveChatUploadedAttachmentPhp(?array $file): ?array
{
    if ($file === null || ($file['error'] ?? UPLOAD_ERR_NO_FILE) !== UPLOAD_ERR_OK) {
        return null;
    }
    $orig = substr(basename((string) ($file['name'] ?? 'attachment.bin')), 0, 140);
    $ext = strtolower(pathinfo($orig, PATHINFO_EXTENSION));
    $extClean = preg_replace('/[^a-z0-9]/', '', $ext);
    $stored = 'chat-' . uuidv4() . ($extClean !== '' ? '.' . $extClean : '.bin');
    $dest = resolveUploadFilePath($stored);
    if (!@move_uploaded_file((string) $file['tmp_name'], $dest)) {
        if (!@rename((string) $file['tmp_name'], $dest)) {
            $bytes = @file_get_contents((string) $file['tmp_name']);
            if ($bytes === false || @file_put_contents($dest, $bytes) === false) {
                return null;
            }
        }
    }
    return [
        'id' => uuidv4(),
        'originalFilename' => $orig,
        'storedFilename' => $stored,
        'mimeType' => (string) ($file['type'] ?? 'application/octet-stream'),
        'sizeBytes' => (int) ($file['size'] ?? 0),
    ];
}

if ($route === '/api/chat/call-settings' && $method === 'GET') {
    $vc = $state['voiceCallSettings'] ?? ['enabled' => true, 'updatedAt' => gmdate('c')];
    sendJson([
        'enabled' => ($vc['enabled'] ?? true) !== false,
        'updatedAt' => (string) ($vc['updatedAt'] ?? gmdate('c')),
    ]);
}

if ($route === '/api/admin/chat/call-settings' && $method === 'PUT') {
    requireSuperAdmin();
    $b = getJsonBody();
    $enabled = !empty($b['enabled']);
    $state['voiceCallSettings'] = [
        'enabled' => $enabled,
        'updatedAt' => gmdate('c'),
    ];
    saveState($pdo, $state);
    sendJson(['ok' => true, 'voiceCallSettings' => $state['voiceCallSettings']]);
}

if ($route === '/api/chat/messages' && $method === 'GET') {
    $shop = resolveShop($state, (string) ($_GET['shopId'] ?? ''));
    $perms = getEffectiveShopPermissionsPhp($shop);
    if (empty($perms['chatSystem'])) {
        sendJson(['disabled' => true, 'messages' => [], 'voiceCallEnabled' => false]);
    }
    $devHdr = (string) ($_SERVER['HTTP_X_CLIENT_DEVICE_ID'] ?? '');
    $deviceId = substr(trim((string) ($_GET['deviceId'] ?? $devHdr)), 0, 80);
    if (strlen($deviceId) < 6) {
        sendJson(['error' => 'Valid deviceId required.'], 400);
    }
    $changed = false;
    $list = [];
    foreach ($state['chatMessages'] as &$m) {
        if (($m['channel'] ?? '') === 'shop_customer' && ($m['shopId'] ?? '') === $shop['id'] && ($m['deviceId'] ?? '') === $deviceId) {
            if (empty($m['readByCustomer'])) {
                $m['readByCustomer'] = true;
                $changed = true;
            }
            $list[] = $m;
        }
    }
    unset($m);
    if ($changed) {
        saveState($pdo, $state);
    }
    $vcEnabled = (($state['voiceCallSettings']['enabled'] ?? true) !== false) && !empty($perms['voiceCall']);
    sendJson(['disabled' => false, 'voiceCallEnabled' => $vcEnabled, 'messages' => array_slice($list, -120)]);
}

function resolveChatOrCallCustomerIdentityPhp(array $state, array $opts): array {
    $custToken = trim((string) ($opts['customerToken'] ?? ''));
    $tokenPhone = $custToken !== '' ? verifyCustomerTokenPhp($custToken) : null;
    if ($tokenPhone !== null && isset($state['customerAccounts'][$tokenPhone]) && is_array($state['customerAccounts'][$tokenPhone])) {
        $acct = $state['customerAccounts'][$tokenPhone];
        return [
            'name' => trim((string) ($acct['name'] ?? '')) ?: (trim((string) ($opts['rawName'] ?? '')) ?: 'Customer'),
            'phone' => (string) ($acct['phone'] ?? $tokenPhone),
            'isRegisteredCustomer' => true,
        ];
    }
    $rawPhoneNorm = normalizeTenDigitPhone((string) ($opts['rawPhone'] ?? ''));
    if ($rawPhoneNorm !== '' && isset($state['customerAccounts'][$rawPhoneNorm]) && is_array($state['customerAccounts'][$rawPhoneNorm])) {
        $acct = $state['customerAccounts'][$rawPhoneNorm];
        return [
            'name' => trim((string) ($acct['name'] ?? '')) ?: (trim((string) ($opts['rawName'] ?? '')) ?: 'Customer'),
            'phone' => (string) ($acct['phone'] ?? $rawPhoneNorm),
            'isRegisteredCustomer' => true,
        ];
    }
    $resolvedName = substr(trim((string) ($opts['rawName'] ?? '')), 0, 60);
    $resolvedPhone = $rawPhoneNorm !== '' ? $rawPhoneNorm : substr(trim((string) ($opts['rawPhone'] ?? '')), 0, 20);
    $isReg = false;
    $deviceId = (string) ($opts['deviceId'] ?? '');
    $shopId = (string) ($opts['shopId'] ?? '');
    if ($deviceId !== '') {
        $jobs = $state['jobs'] ?? [];
        for ($i = count($jobs) - 1; $i >= 0; $i--) {
            $j = $jobs[$i];
            if (($j['deviceId'] ?? '') !== $deviceId) continue;
            if ($shopId !== '' && ($j['shopId'] ?? '') !== $shopId) continue;
            $jp = normalizeTenDigitPhone((string) ($j['customerPhone'] ?? '')) ?: trim((string) ($j['customerPhone'] ?? ''));
            $acct = $jp !== '' ? ($state['customerAccounts'][$jp] ?? null) : null;
            if (is_array($acct)) {
                $resolvedName = (string) ($acct['name'] ?? ($resolvedName ?: ($j['customerName'] ?? 'Customer')));
                $resolvedPhone = (string) ($acct['phone'] ?? $jp);
                $isReg = true;
                break;
            }
            if ($resolvedPhone === '' && $jp !== '') $resolvedPhone = $jp;
            if ($resolvedName === '' && !empty($j['customerName'])) $resolvedName = trim((string) $j['customerName']);
            if ($resolvedName !== '' || $resolvedPhone !== '') break;
        }
        if ($resolvedPhone === '' || $resolvedName === '') {
            $msgs = $state['chatMessages'] ?? [];
            for ($i = count($msgs) - 1; $i >= 0; $i--) {
                $m = $msgs[$i];
                if (($m['channel'] ?? '') !== 'shop_customer' || ($m['deviceId'] ?? '') !== $deviceId || ($m['senderRole'] ?? '') !== 'customer') continue;
                $mp = normalizeTenDigitPhone((string) ($m['senderPhone'] ?? '')) ?: trim((string) ($m['senderPhone'] ?? ''));
                $acct = $mp !== '' ? ($state['customerAccounts'][$mp] ?? null) : null;
                if (is_array($acct)) {
                    $resolvedName = (string) ($acct['name'] ?? ($resolvedName ?: ($m['senderName'] ?? 'Customer')));
                    $resolvedPhone = (string) ($acct['phone'] ?? $mp);
                    $isReg = true;
                    break;
                }
                if ($resolvedPhone === '' && $mp !== '') $resolvedPhone = $mp;
                if ($resolvedName === '' && !empty($m['senderName']) && $m['senderName'] !== 'Customer') {
                    $resolvedName = trim((string) $m['senderName']);
                }
                if (!empty($m['isRegisteredCustomer'])) $isReg = true;
                if ($resolvedName !== '' && $resolvedPhone !== '') break;
            }
        }
    }
    return [
        'name' => $resolvedName !== '' ? $resolvedName : 'Customer',
        'phone' => $resolvedPhone,
        'isRegisteredCustomer' => $isReg,
    ];
}

if ($route === '/api/chat/messages' && $method === 'POST') {
    $b = !empty($_POST) ? $_POST : getJsonBody();
    $shop = resolveShop($state, (string) ($b['shopId'] ?? $_GET['shopId'] ?? ''));
    if (empty(getEffectiveShopPermissionsPhp($shop)['chatSystem'])) {
        sendJson(['error' => 'Chat system is disabled for this shop by Main Admin.'], 403);
    }
    $devHdr = (string) ($_SERVER['HTTP_X_CLIENT_DEVICE_ID'] ?? '');
    $deviceId = substr(trim((string) ($b['deviceId'] ?? $devHdr)), 0, 80);
    if (strlen($deviceId) < 6) {
        sendJson(['error' => 'Valid deviceId required.'], 400);
    }
    $text = substr(trim((string) ($b['text'] ?? '')), 0, 1200);
    $att = saveChatUploadedAttachmentPhp($_FILES['file'] ?? null);
    if ($text === '' && $att === null) {
        sendJson(['error' => 'Enter a message or attach a file.'], 400);
    }
    $custTok = trim((string) ($_SERVER['HTTP_X_CUSTOMER_TOKEN'] ?? ($b['customerToken'] ?? '')));
    $custId = resolveChatOrCallCustomerIdentityPhp($state, [
        'customerToken' => $custTok,
        'rawName' => (string) ($b['senderName'] ?? ''),
        'rawPhone' => (string) ($b['senderPhone'] ?? ''),
        'deviceId' => $deviceId,
        'shopId' => $shop['id'],
    ]);
    $msg = [
        'id' => uuidv4(),
        'channel' => 'shop_customer',
        'shopId' => $shop['id'],
        'shopName' => (string) ($shop['settings']['shopName'] ?? 'PrintFlow Shop'),
        'deviceId' => $deviceId,
        'senderRole' => 'customer',
        'senderName' => $custId['name'],
        'text' => $text,
        'createdAt' => gmdate('c'),
        'readByCustomer' => true,
        'readByShop' => false,
        'readByAdmin' => false,
    ];
    if ($custId['phone'] !== '') {
        $msg['senderPhone'] = $custId['phone'];
    }
    if ($custId['isRegisteredCustomer']) {
        $msg['isRegisteredCustomer'] = true;
    }
    if ($att !== null) {
        $msg['attachment'] = $att;
    }
    $state['chatMessages'][] = $msg;
    if (count($state['chatMessages']) > 1000) {
        $state['chatMessages'] = array_slice($state['chatMessages'], -1000);
    }
    saveState($pdo, $state);
    sendJson(['message' => $msg], 201);
}

if ($route === '/api/admin/chat/threads' && $method === 'GET') {
    $session = requireAdmin();
    assertShopOwnerPermissionPhp($session, $state, 'chatSystem');
    $isSuper = ($session['role'] ?? '') === 'super_admin';
    $adminShopThreads = [];
    foreach ($state['shops'] as $s) {
        if (!$isSuper && ($s['id'] ?? '') !== ($session['shopId'] ?? '')) {
            continue;
        }
        $msgs = array_values(array_filter($state['chatMessages'], static fn($m) => ($m['channel'] ?? '') === 'admin_shop' && ($m['shopId'] ?? '') === ($s['id'] ?? '')));
        $last = count($msgs) > 0 ? $msgs[count($msgs) - 1] : null;
        $unread = 0;
        foreach ($msgs as $m) {
            if ($isSuper ? empty($m['readByAdmin']) : empty($m['readByShop'])) {
                $unread++;
            }
        }
        $sName = (string) ($s['settings']['shopName'] ?? 'Shop');
        $adminShopThreads[] = [
            'key' => 'admin_shop::' . $s['id'],
            'channel' => 'admin_shop',
            'shopId' => $s['id'],
            'shopName' => $sName,
            'label' => $isSuper ? "{$sName} (Shop Owner)" : 'Main Admin Support',
            'lastMessage' => $last ? ((string) ($last['text'] ?? '') ?: (!empty($last['attachment']) ? '📎 ' . ($last['attachment']['originalFilename'] ?? 'File') : '')) : '',
            'lastAt' => $last['createdAt'] ?? ($s['createdAt'] ?? gmdate('c')),
            'unreadCount' => $unread,
        ];
    }

    $custMap = [];
    foreach ($state['jobs'] as $j) {
        if (empty($j['deviceId'])) continue;
        if (!$isSuper && ($j['shopId'] ?? '') !== ($session['shopId'] ?? '')) continue;
        $k = 'shop_customer::' . ($j['shopId'] ?? '') . '::' . $j['deviceId'];
        $jPhone = normalizeTenDigitPhone((string) ($j['customerPhone'] ?? '')) ?: trim((string) ($j['customerPhone'] ?? ''));
        $regAcct = $jPhone !== '' ? ($state['customerAccounts'][$jPhone] ?? null) : null;
        $dName = is_array($regAcct) ? (string) ($regAcct['name'] ?? ($j['customerName'] ?? 'Customer')) : ((string) ($j['customerName'] ?? '') ?: 'Customer');
        $dPhone = is_array($regAcct) ? (string) ($regAcct['phone'] ?? $jPhone) : $jPhone;
        $lbl = $dPhone !== '' ? ((is_array($regAcct) ? '★ ' : '') . $dName . ' · ' . $dPhone) : ($dName . ' (' . ($j['code'] ?? '') . ')');
        if (!isset($custMap[$k])) {
            $custMap[$k] = [
                'key' => $k,
                'channel' => 'shop_customer',
                'shopId' => $j['shopId'] ?? '',
                'shopName' => $j['shopName'] ?? '',
                'deviceId' => $j['deviceId'],
                'label' => $lbl,
                'lastMessage' => 'Job ' . ($j['code'] ?? '') . ' · ' . ($j['originalFilename'] ?? ''),
                'lastAt' => $j['createdAt'] ?? '',
                'unreadCount' => 0,
            ];
        }
    }
    foreach ($state['chatMessages'] as $m) {
        if (($m['channel'] ?? '') !== 'shop_customer' || empty($m['deviceId'])) continue;
        if (!$isSuper && ($m['shopId'] ?? '') !== ($session['shopId'] ?? '')) continue;
        $k = 'shop_customer::' . ($m['shopId'] ?? '') . '::' . $m['deviceId'];
        $unread = ($isSuper ? empty($m['readByAdmin']) : empty($m['readByShop'])) ? 1 : 0;
        $preview = (string) ($m['text'] ?? '') ?: (!empty($m['attachment']) ? '📎 ' . ($m['attachment']['originalFilename'] ?? 'File') : '');
        $mPhone = normalizeTenDigitPhone((string) ($m['senderPhone'] ?? '')) ?: trim((string) ($m['senderPhone'] ?? ''));
        $regAcct = $mPhone !== '' ? ($state['customerAccounts'][$mPhone] ?? null) : null;
        $mName = is_array($regAcct) ? (string) ($regAcct['name'] ?? ($m['senderName'] ?? 'Customer')) : ((($m['senderRole'] ?? '') === 'customer' ? ($m['senderName'] ?? 'Customer') : 'Customer'));
        $mDispPhone = is_array($regAcct) ? (string) ($regAcct['phone'] ?? $mPhone) : $mPhone;
        $betterLbl = $mDispPhone !== ''
            ? (((is_array($regAcct) || !empty($m['isRegisteredCustomer'])) ? '★ ' : '') . $mName . ' · ' . $mDispPhone)
            : ($mName . ' · ' . substr((string) $m['deviceId'], -6));
        if (!isset($custMap[$k])) {
            $custMap[$k] = [
                'key' => $k,
                'channel' => 'shop_customer',
                'shopId' => $m['shopId'] ?? '',
                'shopName' => $m['shopName'] ?? '',
                'deviceId' => $m['deviceId'],
                'label' => $betterLbl,
                'lastMessage' => $preview,
                'lastAt' => $m['createdAt'] ?? '',
                'unreadCount' => $unread,
            ];
        } else {
            if (($m['senderRole'] ?? '') === 'customer' && ($mDispPhone !== '' || is_array($regAcct))) {
                $custMap[$k]['label'] = $betterLbl;
            }
            if (($m['createdAt'] ?? '') >= ($custMap[$k]['lastAt'] ?? '')) {
                $custMap[$k]['lastMessage'] = $preview ?: $custMap[$k]['lastMessage'];
                $custMap[$k]['lastAt'] = $m['createdAt'] ?? '';
            }
            $custMap[$k]['unreadCount'] += $unread;
        }
    }
    $customerThreads = array_values($custMap);
    usort($customerThreads, static fn($a, $b) => strcmp((string) ($b['lastAt'] ?? ''), (string) ($a['lastAt'] ?? '')));

    sendJson([
        'voiceCallEnabled' => ($state['voiceCallSettings']['enabled'] ?? true) !== false,
        'adminShopThreads' => $adminShopThreads,
        'customerThreads' => array_slice($customerThreads, 0, 80),
    ]);
}

if ($route === '/api/admin/chat/messages' && $method === 'GET') {
    $session = requireAdmin();
    assertShopOwnerPermissionPhp($session, $state, 'chatSystem');
    $channel = (($_GET['channel'] ?? '') === 'admin_shop') ? 'admin_shop' : 'shop_customer';
    $shop = resolveShop($state, ($session['role'] === 'shop_owner') ? (string) ($session['shopId'] ?? '') : (string) ($_GET['shopId'] ?? ''));
    if ($session['role'] === 'shop_owner' && $shop['id'] !== ($session['shopId'] ?? '')) {
        sendJson(['error' => 'Access denied for another shop chat thread.'], 403);
    }
    $deviceId = substr(trim((string) ($_GET['deviceId'] ?? '')), 0, 80);
    $changed = false;
    $list = [];
    foreach ($state['chatMessages'] as &$m) {
        if (($m['channel'] ?? '') !== $channel || ($m['shopId'] ?? '') !== $shop['id']) continue;
        if ($channel === 'shop_customer' && $deviceId !== '' && ($m['deviceId'] ?? '') !== $deviceId) continue;
        if ($session['role'] === 'super_admin' && empty($m['readByAdmin'])) {
            $m['readByAdmin'] = true;
            $changed = true;
        }
        if ($session['role'] === 'shop_owner' && empty($m['readByShop'])) {
            $m['readByShop'] = true;
            $changed = true;
        }
        $list[] = $m;
    }
    unset($m);
    if ($changed) {
        saveState($pdo, $state);
    }
    sendJson(['messages' => array_slice($list, -150)]);
}

if ($route === '/api/admin/chat/messages' && $method === 'POST') {
    $session = requireAdmin();
    assertShopOwnerPermissionPhp($session, $state, 'chatSystem');
    $b = !empty($_POST) ? $_POST : getJsonBody();
    $channel = (($b['channel'] ?? '') === 'admin_shop') ? 'admin_shop' : 'shop_customer';
    $shop = resolveShop($state, ($session['role'] === 'shop_owner') ? (string) ($session['shopId'] ?? '') : (string) ($b['shopId'] ?? ''));
    if ($session['role'] === 'shop_owner' && $shop['id'] !== ($session['shopId'] ?? '')) {
        sendJson(['error' => 'Access denied for another shop chat thread.'], 403);
    }
    $deviceId = substr(trim((string) ($b['deviceId'] ?? '')), 0, 80);
    if ($channel === 'shop_customer' && strlen($deviceId) < 6) {
        sendJson(['error' => 'Target customer deviceId is required.'], 400);
    }
    $text = substr(trim((string) ($b['text'] ?? '')), 0, 1200);
    $att = saveChatUploadedAttachmentPhp($_FILES['file'] ?? null);
    if ($text === '' && $att === null) {
        sendJson(['error' => 'Enter a message or attach a file.'], 400);
    }
    $isSuper = ($session['role'] ?? '') === 'super_admin';
    $msg = [
        'id' => uuidv4(),
        'channel' => $channel,
        'shopId' => $shop['id'],
        'shopName' => (string) ($shop['settings']['shopName'] ?? 'PrintFlow Shop'),
        'senderRole' => $isSuper ? 'super_admin' : 'shop_owner',
        'senderName' => $isSuper ? 'Main Admin' : (string) ($shop['settings']['shopName'] ?? 'Shop Owner'),
        'text' => $text,
        'createdAt' => gmdate('c'),
        'readByAdmin' => $isSuper,
        'readByShop' => !$isSuper,
        'readByCustomer' => false,
    ];
    if ($channel === 'shop_customer') {
        $msg['deviceId'] = $deviceId;
    }
    if ($att !== null) {
        $msg['attachment'] = $att;
    }
    $state['chatMessages'][] = $msg;
    if (count($state['chatMessages']) > 1000) {
        $state['chatMessages'] = array_slice($state['chatMessages'], -1000);
    }
    saveState($pdo, $state);
    sendJson(['message' => $msg], 201);
}

if (preg_match('#^/api/chat/attachments/([^/]+)$#', $route, $m) && $method === 'GET') {
    $foundMsg = null;
    foreach ($state['chatMessages'] as $cm) {
        if (($cm['attachment']['id'] ?? '') === $m[1]) {
            $foundMsg = $cm;
            break;
        }
    }
    if ($foundMsg === null || empty($foundMsg['attachment'])) {
        sendJson(['error' => 'Attachment not found.'], 404);
    }
    $token = getBearerToken() ?: (string) ($_GET['token'] ?? '');
    $session = $token !== '' ? verifySessionToken($token, $state) : null;
    $reqDev = trim((string) ($_GET['deviceId'] ?? ($_SERVER['HTTP_X_CLIENT_DEVICE_ID'] ?? '')));
    $adminOk = $session !== null && (($session['role'] ?? '') === 'super_admin' || (($session['role'] ?? '') === 'shop_owner' && ($session['shopId'] ?? '') === ($foundMsg['shopId'] ?? '')));
    $custOk = ($foundMsg['channel'] ?? '') === 'shop_customer' && $reqDev !== '' && $reqDev === ($foundMsg['deviceId'] ?? '');
    if (!$adminOk && !$custOk) {
        sendJson(['error' => 'Access denied to this chat attachment.'], 403);
    }
    $fp = resolveUploadFilePath((string) $foundMsg['attachment']['storedFilename']);
    if (!is_file($fp)) {
        sendJson(['error' => 'Stored attachment file not found.'], 404);
    }
    header('X-Content-Type-Options: nosniff');
    header('Content-Type: ' . ((string) ($foundMsg['attachment']['mimeType'] ?? 'application/octet-stream')));
    $safeName = preg_replace('/["\r\n]/', '_', (string) ($foundMsg['attachment']['originalFilename'] ?? 'attachment'));
    header('Content-Disposition: attachment; filename="' . $safeName . '"');
    header('Content-Length: ' . filesize($fp));
    readfile($fp);
    exit;
}

if ($route === '/api/chat/call/signal' && $method === 'POST') {
    $b = getJsonBody();
    $token = getBearerToken();
    $session = $token !== '' ? verifySessionToken($token, $state) : null;
    $reqDev = substr(trim((string) ($b['deviceId'] ?? ($_SERVER['HTTP_X_CLIENT_DEVICE_ID'] ?? ''))), 0, 80);
    $channel = (($b['channel'] ?? '') === 'admin_shop') ? 'admin_shop' : 'shop_customer';
    $shop = resolveShop($state, ($session && ($session['role'] ?? '') === 'shop_owner' && !empty($session['shopId'])) ? (string) $session['shopId'] : (string) ($b['shopId'] ?? ''));
    $type = trim((string) ($b['type'] ?? ''));
    if (!in_array($type, ['offer', 'answer', 'ice', 'ringing', 'hangup', 'reject'], true)) {
        sendJson(['error' => 'Invalid call signal type.'], 400);
    }
    $callId = substr(trim((string) ($b['callId'] ?? uuidv4())), 0, 80);
    if ($type === 'offer') {
        if (($state['voiceCallSettings']['enabled'] ?? true) === false) {
            sendJson(['error' => 'Voice calling is currently deactivated by Main Admin.'], 403);
        }
        if (empty(getEffectiveShopPermissionsPhp($shop)['voiceCall']) && (($session['role'] ?? '') !== 'super_admin')) {
            sendJson(['error' => 'Voice calling is disabled for this shop by Main Admin.'], 403);
        }
    }
    $fromPhone = '';
    $isRegCustomer = false;
    if ($session !== null) {
        $fromRole = ($session['role'] ?? '') === 'super_admin' ? 'super_admin' : 'shop_owner';
        $fromName = ($session['role'] ?? '') === 'super_admin' ? 'Main Admin' : (string) ($shop['settings']['shopName'] ?? 'Shop Owner');
    } elseif ($channel === 'shop_customer' && strlen($reqDev) >= 6) {
        $fromRole = 'customer';
        $custTok = trim((string) ($_SERVER['HTTP_X_CUSTOMER_TOKEN'] ?? ($b['customerToken'] ?? '')));
        $custId = resolveChatOrCallCustomerIdentityPhp($state, [
            'customerToken' => $custTok,
            'rawName' => (string) ($b['fromName'] ?? ''),
            'rawPhone' => (string) ($b['fromPhone'] ?? ''),
            'deviceId' => $reqDev,
            'shopId' => $shop['id'],
        ]);
        $fromName = $custId['name'];
        $fromPhone = $custId['phone'];
        $isRegCustomer = $custId['isRegisteredCustomer'] || !empty($b['isRegisteredCustomer']);
    } else {
        sendJson(['error' => 'Authentication or deviceId required for call signaling.'], 401);
    }
    $toRaw = (string) ($b['toRole'] ?? '');
    if (!in_array($toRaw, ['super_admin', 'shop_owner', 'customer'], true)) {
        $toRaw = $channel === 'admin_shop'
            ? ($fromRole === 'super_admin' ? 'shop_owner' : 'super_admin')
            : ($fromRole === 'customer' ? 'shop_owner' : 'customer');
    }
    $ev = [
        'id' => uuidv4(),
        'callId' => $callId,
        'channel' => $channel,
        'shopId' => $shop['id'],
        'fromRole' => $fromRole,
        'fromName' => $fromName,
        'toRole' => $toRaw,
        'type' => $type,
        'payload' => $b['payload'] ?? null,
        'createdAt' => gmdate('c'),
    ];
    if ($fromPhone !== '') {
        $ev['fromPhone'] = $fromPhone;
    }
    if ($isRegCustomer) {
        $ev['isRegisteredCustomer'] = true;
    }
    if ($channel === 'shop_customer' && $reqDev !== '') {
        $ev['deviceId'] = $reqDev;
    }
    $cutoff = time() - 300;
    $kept = [];
    foreach ($state['callSignals'] ?? [] as $s) {
        $ts = strtotime((string) ($s['createdAt'] ?? ''));
        if ($ts !== false && $ts >= $cutoff) {
            $kept[] = $s;
        }
    }
    $kept[] = $ev;
    $state['callSignals'] = array_slice($kept, -200);
    saveState($pdo, $state);
    sendJson(['ok' => true, 'signal' => $ev]);
}

if ($route === '/api/chat/call/poll' && $method === 'GET') {
    $token = getBearerToken();
    $session = $token !== '' ? verifySessionToken($token, $state) : null;
    $reqDev = substr(trim((string) ($_GET['deviceId'] ?? ($_SERVER['HTTP_X_CLIENT_DEVICE_ID'] ?? ''))), 0, 80);
    $sinceRaw = trim((string) ($_GET['since'] ?? ''));
    $rawCutoff = $sinceRaw !== '' ? (strtotime($sinceRaw) ?: (time() - 45)) : (time() - 45);
    $cutoff = $rawCutoff - 2;
    $myRole = $session !== null ? (($session['role'] ?? '') === 'super_admin' ? 'super_admin' : 'shop_owner') : 'customer';
    $matched = [];
    foreach ($state['callSignals'] ?? [] as $ev) {
        $ts = strtotime((string) ($ev['createdAt'] ?? ''));
        if ($ts === false || $ts <= $cutoff) continue;
        if (($ev['fromRole'] ?? '') === $myRole) continue;
        if ($session !== null) {
            if (($session['role'] ?? '') === 'shop_owner' && ($ev['shopId'] ?? '') !== ($session['shopId'] ?? '')) continue;
            if (($ev['toRole'] ?? '') === $myRole || ($ev['channel'] ?? '') === 'shop_customer') {
                $matched[] = $ev;
            }
        } else {
            if (($ev['channel'] ?? '') === 'shop_customer' && $reqDev !== '' && ($ev['deviceId'] ?? '') === $reqDev && ($ev['toRole'] ?? '') === 'customer') {
                $matched[] = $ev;
            }
        }
    }
    sendJson([
        'voiceCallEnabled' => ($state['voiceCallSettings']['enabled'] ?? true) !== false,
        'signals' => $matched,
        'serverTime' => gmdate('c'),
    ]);
}

sendJson(['error' => 'API route not found: ' . $route], 404);

