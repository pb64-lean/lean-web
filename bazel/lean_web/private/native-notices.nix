{ nixpkgsPath }:
let
  pkgs = import (builtins.toPath nixpkgsPath) {};
  packages = {
    lean = { package = pkgs.lean4_upstream_std_http; files = [ "LICENSE" "LICENSES" ]; };
    openssl = { package = pkgs.openssl; files = [ "LICENSE.txt" ]; };
    libuv = { package = pkgs.libuv; files = [ "LICENSE" "LICENSE-extra" "LICENSE-docs" ]; };
    glibc = { package = pkgs.glibc; files = [ "COPYING" "COPYING.LIB" "LICENSES" ]; };
    gmp = { package = pkgs.gmp; files = [ "COPYING" "COPYINGv2" "COPYINGv3" "COPYING.LESSERv3" ]; };
    gcc = { package = pkgs.gcc.cc; files = [ "COPYING3" "COPYING.RUNTIME" ]; };
  };
  metadata = builtins.mapAttrs (name: value: {
    inherit name;
    version = value.package.version;
    source = toString value.package.src;
    licenses = map (license: license.spdxId or license.shortName) (pkgs.lib.toList value.package.meta.license);
    runtimeException = if name == "gcc" then "GCC-exception-3.1" else null;
    notices = value.files;
  }) packages;
in pkgs.runCommand "lean-web-native-notices" {
  nativeBuildInputs = [ pkgs.gnutar pkgs.xz pkgs.bzip2 ];
} (''
  mkdir -p "$out"
  printf '%s\n' ${pkgs.lib.escapeShellArg (builtins.toJSON metadata)} > "$out/packages.json"
'' + pkgs.lib.concatStrings (pkgs.lib.mapAttrsToList (name: value: ''
  mkdir -p "$out/${name}" unpack-${name}
  if [ -d ${value.package.src} ]; then
    source=${value.package.src}
  else
    tar -xf ${value.package.src} -C unpack-${name} --strip-components=1
    source="$PWD/unpack-${name}"
  fi
  ${pkgs.lib.concatMapStrings (file: ''
    cp "$source/${file}" "$out/${name}/${file}"
  '') value.files}
'') packages))
