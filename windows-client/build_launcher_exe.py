#!/usr/bin/env python3
"""
Builds a genuine, spec-compliant Win32 PE32 (x86) executable stub:
  windows-client/PrintFlow-Admin-Launcher.exe

When executed on Windows (32-bit or 64-bit), it reads itself, locates the
appended `#__PRINTFLOW_PS1_START__` UTF-8 PowerShell installer payload, writes it
with a UTF-8 BOM to `%LOCALAPPDATA%\\PrintFlowAdminPC\\PrintFlow-Admin-Setup.ps1`,
and launches `powershell.exe -NoProfile -ExecutionPolicy Bypass -File "..."`.
"""

import os
import struct
import subprocess
import tempfile

IMAGE_BASE = 0x00400000
TEXT_RVA = 0x1000
IDATA_RVA = 0x2000
DATA_RVA = 0x3000

TEXT_VA = IMAGE_BASE + TEXT_RVA
IDATA_VA = IMAGE_BASE + IDATA_RVA
DATA_VA = IMAGE_BASE + DATA_RVA

KERNEL32_FUNCS = [
    "GetModuleFileNameA",
    "CreateFileA",
    "GetFileSize",
    "VirtualAlloc",
    "ReadFile",
    "CloseHandle",
    "GetEnvironmentVariableA",
    "GetTempPathA",
    "CreateDirectoryA",
    "WriteFile",
    "CreateProcessA",
    "WaitForSingleObject",
    "GetExitCodeProcess",
    "ExitProcess",
    "GetStdHandle",
    "Sleep",
]

# Fixed IAT RVA at 0x2040 -> VA 0x00402040
IAT_RVA = IDATA_RVA + 0x40
IAT_VA = IMAGE_BASE + IAT_RVA
IAT = {name: IAT_VA + idx * 4 for idx, name in enumerate(KERNEL32_FUNCS)}

# Fixed .data constants & buffers
STR_BANNER = DATA_VA + 0x000
STR_ERR = DATA_VA + 0x040
STR_MARKER_REST = DATA_VA + 0x091  # Notice byte 0 ('#') is NOT in .data! Stored starting with '!' at 0x090
STR_ENV = DATA_VA + 0x0B0
STR_SUBDIR = DATA_VA + 0x0C0
STR_PS1NAME = DATA_VA + 0x0E0
STR_CMD_PRE = DATA_VA + 0x100
STR_QUOTE = DATA_VA + 0x140
BOM_UTF8 = DATA_VA + 0x144

VAR_BYTES_RW = DATA_VA + 0x200
VAR_EXIT_CODE = DATA_VA + 0x204
VAR_FILE_SIZE = DATA_VA + 0x208
VAR_PBUF = DATA_VA + 0x210
VAR_SI = DATA_VA + 0x220
VAR_PI = DATA_VA + 0x270

BUF_EXE_PATH = DATA_VA + 0x290
BUF_DIR_PATH = DATA_VA + 0x4A0
BUF_PS1_PATH = DATA_VA + 0x6B0
BUF_CMD_LINE = DATA_VA + 0x8C0


def build_asm() -> str:
    return f"""
.intel_syntax noprefix
.globl _start
_start:
    # Print banner to stdout
    push -11
    call dword ptr [{IAT['GetStdHandle']:#x}]
    cmp eax, -1
    je skip_banner
    test eax, eax
    je skip_banner
    push 0
    push {VAR_BYTES_RW:#x}
    push 54
    push {STR_BANNER:#x}
    push eax
    call dword ptr [{IAT['WriteFile']:#x}]
skip_banner:

    # 1. GetModuleFileNameA(0, BUF_EXE_PATH, 512)
    push 512
    push {BUF_EXE_PATH:#x}
    push 0
    call dword ptr [{IAT['GetModuleFileNameA']:#x}]
    test eax, eax
    jz err_exit

    # 2. CreateFileA(BUF_EXE_PATH, GENERIC_READ=0x80000000, FILE_SHARE_READ=1, 0, OPEN_EXISTING=3, 0x80, 0)
    push 0
    push 0x80
    push 3
    push 0
    push 1
    push 0x80000000
    push {BUF_EXE_PATH:#x}
    call dword ptr [{IAT['CreateFileA']:#x}]
    cmp eax, -1
    je err_exit
    mov esi, eax

    # 3. GetFileSize(esi, 0)
    push 0
    push esi
    call dword ptr [{IAT['GetFileSize']:#x}]
    cmp eax, -1
    je close_self_err
    cmp eax, 0x200
    jb close_self_err
    mov dword ptr [{VAR_FILE_SIZE:#x}], eax

    # 4. VirtualAlloc(0, eax + 4096, 0x3000, 0x04)
    add eax, 4096
    push 0x04
    push 0x3000
    push eax
    push 0
    call dword ptr [{IAT['VirtualAlloc']:#x}]
    test eax, eax
    jz close_self_err
    mov dword ptr [{VAR_PBUF:#x}], eax

    # 5. ReadFile(esi, pBuf, fileSize, &bytesRead, 0)
    push 0
    push {VAR_BYTES_RW:#x}
    push dword ptr [{VAR_FILE_SIZE:#x}]
    push eax
    push esi
    call dword ptr [{IAT['ReadFile']:#x}]
    push eax
    push esi
    call dword ptr [{IAT['CloseHandle']:#x}]
    pop eax
    test eax, eax
    jz err_exit

    # 6. Scan for 24-byte marker "#__PRINTFLOW_PS1_START__"
    # Byte 0 is checked against 0x23 ('#') directly so literal marker never appears in .data
    mov esi, dword ptr [{VAR_PBUF:#x}]
    mov ecx, dword ptr [{VAR_BYTES_RW:#x}]
    cmp ecx, 25
    jb err_exit
    lea edx, [esi + ecx - 24]
scan_loop:
    cmp esi, edx
    ja err_exit
    cmp byte ptr [esi], 0x23
    jne scan_next
    push esi
    push edx
    lea eax, [esi + 1]
    mov edi, {STR_MARKER_REST:#x}
    mov ecx, 23
cmp_loop:
    mov bl, byte ptr [eax]
    cmp bl, byte ptr [edi]
    jne cmp_fail
    inc eax
    inc edi
    dec ecx
    jnz cmp_loop
    # Matched!
    pop edx
    pop esi
    jmp marker_found
cmp_fail:
    pop edx
    pop esi
scan_next:
    inc esi
    jmp scan_loop

close_self_err:
    push esi
    call dword ptr [{IAT['CloseHandle']:#x}]
    jmp err_exit

marker_found:
    # Skip 24-byte marker + any CR/LF characters
    lea ebx, [esi + 24]
    mov eax, dword ptr [{VAR_PBUF:#x}]
    add eax, dword ptr [{VAR_BYTES_RW:#x}]
skip_crlf:
    cmp ebx, eax
    jae err_exit
    mov cl, byte ptr [ebx]
    cmp cl, 0x0D
    je adv_crlf
    cmp cl, 0x0A
    je adv_crlf
    jmp payload_ready
adv_crlf:
    inc ebx
    jmp skip_crlf

payload_ready:
    # ebx = payload start, edi = payload length
    mov edi, eax
    sub edi, ebx
    test edi, edi
    jle err_exit

    # 7. GetEnvironmentVariableA("LOCALAPPDATA", BUF_DIR_PATH, 450)
    push 450
    push {BUF_DIR_PATH:#x}
    push {STR_ENV:#x}
    call dword ptr [{IAT['GetEnvironmentVariableA']:#x}]
    test eax, eax
    jz use_temp_dir
    cmp eax, 450
    jae use_temp_dir
    jmp dir_ready
use_temp_dir:
    push 450
    push {BUF_DIR_PATH:#x}
    call dword ptr [{IAT['GetTempPathA']:#x}]
    test eax, eax
    jz err_exit
dir_ready:
    # Strip trailing backslash if any
    mov esi, {BUF_DIR_PATH:#x}
    call strlen_esi
    test ecx, ecx
    jz err_exit
    cmp byte ptr [esi + ecx - 1], 0x5C
    jne no_strip_bs
    mov byte ptr [esi + ecx - 1], 0
no_strip_bs:

    # Append "\\PrintFlowAdminPC" to BUF_DIR_PATH
    push edi
    mov edi, {BUF_DIR_PATH:#x}
    mov esi, {STR_SUBDIR:#x}
    call strcat_edi_esi
    pop edi

    # CreateDirectoryA(BUF_DIR_PATH, 0)
    push 0
    push {BUF_DIR_PATH:#x}
    call dword ptr [{IAT['CreateDirectoryA']:#x}]

    # Build BUF_PS1_PATH = BUF_DIR_PATH + "\\PrintFlow-Admin-Setup.ps1"
    push edi
    mov edi, {BUF_PS1_PATH:#x}
    mov esi, {BUF_DIR_PATH:#x}
    call strcpy_edi_esi
    mov edi, {BUF_PS1_PATH:#x}
    mov esi, {STR_PS1NAME:#x}
    call strcat_edi_esi
    pop edi

    # 8. CreateFileA(BUF_PS1_PATH, GENERIC_WRITE=0x40000000, 0, 0, CREATE_ALWAYS=2, 0x80, 0)
    push 0
    push 0x80
    push 2
    push 0
    push 0
    push 0x40000000
    push {BUF_PS1_PATH:#x}
    call dword ptr [{IAT['CreateFileA']:#x}]
    cmp eax, -1
    je err_exit
    mov esi, eax

    # Write UTF-8 BOM (3 bytes)
    push 0
    push {VAR_BYTES_RW:#x}
    push 3
    push {BOM_UTF8:#x}
    push esi
    call dword ptr [{IAT['WriteFile']:#x}]
    test eax, eax
    jz close_out_err

    # Write PS1 payload (ebx, edi bytes)
    push 0
    push {VAR_BYTES_RW:#x}
    push edi
    push ebx
    push esi
    call dword ptr [{IAT['WriteFile']:#x}]
    push eax
    push esi
    call dword ptr [{IAT['CloseHandle']:#x}]
    pop eax
    test eax, eax
    jz err_exit

    # 9. Build BUF_CMD_LINE = STR_CMD_PRE + BUF_PS1_PATH + '"'
    mov edi, {BUF_CMD_LINE:#x}
    mov esi, {STR_CMD_PRE:#x}
    call strcpy_edi_esi
    mov edi, {BUF_CMD_LINE:#x}
    mov esi, {BUF_PS1_PATH:#x}
    call strcat_edi_esi
    mov edi, {BUF_CMD_LINE:#x}
    mov esi, {STR_QUOTE:#x}
    call strcat_edi_esi

    # Set STARTUPINFOA.cb = 68
    mov dword ptr [{VAR_SI:#x}], 68

    # 10. CreateProcessA(0, BUF_CMD_LINE, 0, 0, 0, 0, 0, 0, VAR_SI, VAR_PI)
    push {VAR_PI:#x}
    push {VAR_SI:#x}
    push 0
    push 0
    push 0
    push 0
    push 0
    push 0
    push {BUF_CMD_LINE:#x}
    push 0
    call dword ptr [{IAT['CreateProcessA']:#x}]
    test eax, eax
    jz err_exit

    # WaitForSingleObject(pi.hProcess, INFINITE)
    push -1
    push dword ptr [{VAR_PI:#x}]
    call dword ptr [{IAT['WaitForSingleObject']:#x}]

    # GetExitCodeProcess(pi.hProcess, &exitCode)
    push {VAR_EXIT_CODE:#x}
    push dword ptr [{VAR_PI:#x}]
    call dword ptr [{IAT['GetExitCodeProcess']:#x}]

    push dword ptr [{VAR_PI:#x}]
    call dword ptr [{IAT['CloseHandle']:#x}]
    push dword ptr [{VAR_PI + 4:#x}]
    call dword ptr [{IAT['CloseHandle']:#x}]

    push dword ptr [{VAR_EXIT_CODE:#x}]
    call dword ptr [{IAT['ExitProcess']:#x}]

close_out_err:
    push esi
    call dword ptr [{IAT['CloseHandle']:#x}]

err_exit:
    push -11
    call dword ptr [{IAT['GetStdHandle']:#x}]
    cmp eax, -1
    je err_sleep
    test eax, eax
    je err_sleep
    push 0
    push {VAR_BYTES_RW:#x}
    push 67
    push {STR_ERR:#x}
    push eax
    call dword ptr [{IAT['WriteFile']:#x}]
err_sleep:
    push 5000
    call dword ptr [{IAT['Sleep']:#x}]
    push 1
    call dword ptr [{IAT['ExitProcess']:#x}]

# Helpers
strlen_esi:
    xor ecx, ecx
strlen_lp:
    cmp byte ptr [esi + ecx], 0
    je strlen_dn
    inc ecx
    jmp strlen_lp
strlen_dn:
    ret

strcpy_edi_esi:
    mov al, byte ptr [esi]
    mov byte ptr [edi], al
    inc esi
    inc edi
    test al, al
    jnz strcpy_edi_esi
    ret

strcat_edi_esi:
    cmp byte ptr [edi], 0
    je strcpy_edi_esi
    inc edi
    jmp strcat_edi_esi
"""


def assemble_text() -> bytes:
    with tempfile.TemporaryDirectory() as td:
        s_path = os.path.join(td, "stub.s")
        o_path = os.path.join(td, "stub.o")
        bin_path = os.path.join(td, "stub.bin")
        with open(s_path, "w", encoding="utf-8") as f:
            f.write(build_asm())
        subprocess.run(["as", "--32", s_path, "-o", o_path], check=True)
        subprocess.run(
            ["ld", "-m", "elf_i386", "-Ttext", hex(TEXT_VA), "--oformat=binary", o_path, "-o", bin_path],
            check=True,
        )
        with open(bin_path, "rb") as f:
            return f.read()


def align_up(val: int, align: int) -> int:
    return (val + align - 1) // align * align


def build_idata() -> tuple[bytes, int, int]:
    """
    Layout inside .idata (RVA 0x2000):
      0x000..0x027: IMAGE_IMPORT_DESCRIPTOR[2] (40 bytes)
      0x040..0x083: IAT (17 dwords: 16 funcs + NULL)
      0x0A0..0x0E3: ILT (17 dwords: 16 funcs + NULL)
      0x100..     : Hint/Name table + "KERNEL32.dll\\0"
    """
    buf = bytearray(0x400)
    ilt_rva = IDATA_RVA + 0xA0
    iat_rva = IAT_RVA
    cursor = 0x100

    for idx, fn in enumerate(KERNEL32_FUNCS):
        fn_bytes = fn.encode("ascii") + b"\x00"
        hint_entry = struct.pack("<H", 0) + fn_bytes
        if len(hint_entry) % 2 == 1:
            hint_entry += b"\x00"
        entry_rva = IDATA_RVA + cursor
        buf[cursor : cursor + len(hint_entry)] = hint_entry
        cursor += len(hint_entry)

        struct.pack_into("<I", buf, 0x40 + idx * 4, entry_rva)
        struct.pack_into("<I", buf, 0xA0 + idx * 4, entry_rva)

    dll_name = b"KERNEL32.dll\x00"
    dll_name_rva = IDATA_RVA + cursor
    buf[cursor : cursor + len(dll_name)] = dll_name
    cursor += len(dll_name)

    # IMAGE_IMPORT_DESCRIPTOR for KERNEL32.dll
    struct.pack_into("<IIIII", buf, 0x00, ilt_rva, 0, 0, dll_name_rva, iat_rva)
    iat_size = (len(KERNEL32_FUNCS) + 1) * 4
    return bytes(buf[:0x400]), 40, iat_size


def build_data() -> bytes:
    buf = bytearray(0x1000)

    def put(rel_off: int, raw: bytes) -> None:
        buf[rel_off : rel_off + len(raw)] = raw

    put(0x000, b"PrintFlow Admin PC Software - Launching installer...\r\n\x00")
    put(0x040, b"ERROR: Installer payload not found or PowerShell could not start.\r\n\x00")
    # Byte 0 is '!' instead of '#' so literal marker never exists in .data!
    put(0x090, b"!__PRINTFLOW_PS1_START__\x00")
    put(0x0B0, b"LOCALAPPDATA\x00")
    put(0x0C0, b"\\PrintFlowAdminPC\x00")
    put(0x0E0, b"\\PrintFlow-Admin-Setup.ps1\x00")
    put(0x100, b'powershell.exe -NoProfile -ExecutionPolicy Bypass -File "\x00')
    put(0x140, b'"\x00')
    put(0x144, b"\xEF\xBB\xBF")
    return bytes(buf)


def compute_pe_checksum(pe_bytes: bytes, checksum_offset: int) -> int:
    checksum = 0
    padded = pe_bytes + (b"\x00" if len(pe_bytes) % 2 else b"")
    for i in range(0, len(padded), 2):
        if i in (checksum_offset, checksum_offset + 2):
            continue
        word = struct.unpack_from("<H", padded, i)[0]
        checksum += word
        checksum = (checksum & 0xFFFF) + (checksum >> 16)
    checksum = (checksum & 0xFFFF) + (checksum >> 16)
    return (checksum + len(pe_bytes)) & 0xFFFFFFFF


def build_pe32(out_path: str) -> None:
    text_code = assemble_text()
    text_raw = text_code.ljust(align_up(len(text_code), 0x200), b"\x90")
    idata_raw_full, import_dir_size, iat_size = build_idata()
    idata_raw = idata_raw_full[:0x400]
    data_raw = build_data()[:0x200]  # Only initialized constants; rest zero-filled in VirtualSize=0x1000!

    file_align = 0x200
    sec_align = 0x1000
    headers_size = 0x200

    text_ptr = headers_size
    idata_ptr = text_ptr + len(text_raw)
    data_ptr = idata_ptr + len(idata_raw)

    size_of_image = 0x4000

    # DOS Header + tiny DOS stub
    dos_hdr = bytearray(0x80)
    struct.pack_into("<H", dos_hdr, 0x00, 0x5A4D)  # MZ
    struct.pack_into("<H", dos_hdr, 0x02, 0x0090)
    struct.pack_into("<H", dos_hdr, 0x04, 0x0003)
    struct.pack_into("<H", dos_hdr, 0x08, 0x0004)
    struct.pack_into("<H", dos_hdr, 0x0C, 0xFFFF)
    struct.pack_into("<H", dos_hdr, 0x10, 0x00B8)
    struct.pack_into("<H", dos_hdr, 0x18, 0x0040)
    struct.pack_into("<I", dos_hdr, 0x3C, 0x0080)  # e_lfanew = 0x80

    # PE Signature + COFF File Header (20 bytes)
    pe_sig = b"PE\x00\x00"
    coff = struct.pack(
        "<HHIIIHH",
        0x014C,  # Machine: i386
        3,       # NumberOfSections
        0,       # TimeDateStamp
        0,       # PointerToSymbolTable
        0,       # NumberOfSymbols
        0x00E0,  # SizeOfOptionalHeader (224)
        0x0103,  # Characteristics: RELOCS_STRIPPED | EXECUTABLE_IMAGE | 32BIT_MACHINE
    )

    # PE32 Optional Header (96 bytes fixed + 16 * 8 = 128 bytes data directories = 224 bytes)
    opt_fixed = struct.pack(
        "<HBBIIIIIIIIIHHHHHHIIIIHHIIIIII",
        0x010B,          # Magic: PE32
        14, 0,           # Linker version
        len(text_raw),   # SizeOfCode
        len(idata_raw) + 0x1000,  # SizeOfInitializedData
        0,               # SizeOfUninitializedData
        TEXT_RVA,        # AddressOfEntryPoint
        TEXT_RVA,        # BaseOfCode
        IDATA_RVA,       # BaseOfData
        IMAGE_BASE,      # ImageBase
        sec_align,       # SectionAlignment
        file_align,      # FileAlignment
        5, 1,            # OS version 5.1
        1, 0,            # Image version 1.0
        5, 1,            # Subsystem version 5.1
        0,               # Win32VersionValue
        size_of_image,   # SizeOfImage
        headers_size,    # SizeOfHeaders
        0,               # CheckSum (filled after)
        3,               # Subsystem: IMAGE_SUBSYSTEM_WINDOWS_CUI
        0x0100,          # DllCharacteristics: NX_COMPAT (no DYNAMIC_BASE since RELOCS_STRIPPED)
        0x00100000,      # SizeOfStackReserve
        0x00001000,      # SizeOfStackCommit
        0x00100000,      # SizeOfHeapReserve
        0x00001000,      # SizeOfHeapCommit
        0,               # LoaderFlags
        16,              # NumberOfRvaAndSizes
    )

    data_dirs = bytearray(16 * 8)
    struct.pack_into("<II", data_dirs, 1 * 8, IDATA_RVA, import_dir_size)  # Import Table
    struct.pack_into("<II", data_dirs, 12 * 8, IAT_RVA, iat_size)          # IAT

    def make_sec(name: bytes, vsize: int, rva: int, raw_size: int, raw_ptr: int, chars: int) -> bytes:
        return struct.pack("<8sIIIIIIHHI", name.ljust(8, b"\x00"), vsize, rva, raw_size, raw_ptr, 0, 0, 0, 0, chars)

    sec_text = make_sec(b".text", align_up(len(text_code), 0x10), TEXT_RVA, len(text_raw), text_ptr, 0x60000020)
    sec_idata = make_sec(b".idata", len(idata_raw), IDATA_RVA, len(idata_raw), idata_ptr, 0xC0000040)
    sec_data = make_sec(b".data", 0x1000, DATA_RVA, len(data_raw), data_ptr, 0xC0000040)

    all_headers = bytes(dos_hdr) + pe_sig + coff + opt_fixed + bytes(data_dirs) + sec_text + sec_idata + sec_data
    assert len(all_headers) <= headers_size, f"Headers too big: {len(all_headers)}"
    padded_headers = all_headers.ljust(headers_size, b"\x00")

    pe_img = bytearray(padded_headers + text_raw + idata_raw + data_raw)
    checksum_offset = 0x80 + 4 + 20 + 64
    struct.pack_into("<I", pe_img, checksum_offset, compute_pe_checksum(bytes(pe_img), checksum_offset))

    with open(out_path, "wb") as f:
        f.write(pe_img)
    print(f"Built {out_path} ({len(pe_img)} bytes, .text={len(text_code)} bytes)")


if __name__ == "__main__":
    here = os.path.dirname(os.path.abspath(__file__))
    build_pe32(os.path.join(here, "PrintFlow-Admin-Launcher.exe"))
