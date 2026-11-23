{
  pkgs,
  lib,
  config,
  inputs,
  ...
}:

{
  packages = [
    pkgs.nodejs_26
    pkgs.pnpm
  ];

  enterShell = ''
    export PATH="$PWD/node_modules/.bin:$PATH"
  '';

  scripts = {
    dev.exec = ''pnpm run dev "$@"'';
    build.exec = ''pnpm run build "$@"'';
    preview.exec = ''pnpm run preview "$@"'';
    astro.exec = ''pnpm run astro "$@"'';
    fmt.exec = ''pnpm run fmt "$@"'';
    fmt-write.exec = ''pnpm run fmt:write "$@"'';
    lint.exec = ''pnpm run lint "$@"'';
    check.exec = ''pnpm run check "$@"'';
    new-note.exec = ''
      DATE=$(date -u +%Y-%m-%d)
      echo "$DATE"
      nvim "content/now/$DATE.mdx"
    '';
    new-post.exec = ''
      DATE=$(date -u +%Y-%m-%d)
      echo "$DATE"
      nvim "content/blog/$DATE.mdx"
    '';
    funnel.exec = ''
      dev --host &
      sleep 2
      sudo tailscale funnel --bg 4321
    '';
    funnel-off.exec = "sudo tailscale funnel --https=443 off";
    sync-icons.exec = ''
      rsync -av --include="*/" --include="*.svg" --exclude="*" \
        src/icons/fa-pro/ ivy@lovecomputer:/home/ivy/fa-pro-icons/
    '';
  };
}
