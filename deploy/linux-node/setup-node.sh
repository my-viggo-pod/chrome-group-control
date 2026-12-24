#!/usr/bin/env bash
set -euo pipefail

# 受控 Linux 节点一键初始化脚本（Ubuntu 24.04）
# 能力：Tailscale 组网 + /dev/uinput 仿真键鼠 + 无头 Wayland (labwc) + 纯净 Google Chrome + Ntarasiuk/glass

NODE_PROFILE="${1:-node-01}"
if [[ ! "${NODE_PROFILE}" =~ ^[a-zA-Z0-9_-]+$ ]]; then
  echo "错误：NODE_PROFILE 仅允许字母、数字、下划线与连字符（^[a-zA-Z0-9_-]+$），收到: ${NODE_PROFILE}" >&2
  exit 1
fi

echo "[1/4] 配置 /dev/uinput 内核虚拟键鼠权限与开机加载（零 DOM 合成）..."
echo 'uinput' | sudo tee /etc/modules-load.d/uinput.conf >/dev/null
sudo modprobe uinput
# 清理旧版 99-uinput.rules，避免字典序覆盖 60-cgc-uinput.rules
sudo rm -f /etc/udev/rules.d/99-uinput.rules
echo 'KERNEL=="uinput", SUBSYSTEM=="misc", GROUP="input", MODE="0660", OPTIONS+="static_node=uinput"' \
  | sudo tee /etc/udev/rules.d/60-cgc-uinput.rules >/dev/null
sudo usermod -aG input "$USER"
sudo udevadm control --reload-rules
sudo udevadm trigger --subsystem-match=misc --sysname-match=uinput

echo "[2/4] 安装无头 Wayland 合成器 (labwc)、PipeWire 与基础工具..."
sudo apt-get update
sudo apt-get install -y labwc pipewire wireplumber xdg-desktop-portal-wlr wl-clipboard curl ca-certificates sysstat

echo "[3/4] 检查 Tailscale 与 Ntarasiuk/glass..."
if ! command -v tailscale >/dev/null 2>&1; then
  echo "请按官方文档安装开源 Tailscale 客户端后执行: sudo tailscale up --advertise-tags=tag:chrome-node"
fi
if ! command -v glass >/dev/null 2>&1; then
  echo "请从 https://github.com/Ntarasiuk/glass/releases 下载校验后的二进制并启用 systemd --user 服务"
  echo "建议仅允许 Tailscale 网段访问 Glass: glass config allow-from 100.64.0.0/10"
fi

echo "[4/4] 生成纯净 Google Chrome 启动脚本（零 CDP / 零 WebDriver）..."
mkdir -p "$HOME/.local/bin" "$HOME/.chrome-profiles/${NODE_PROFILE}"
cat > "$HOME/.local/bin/start-clean-chrome.sh" <<EOF
#!/usr/bin/env bash
set -euo pipefail
# 必须启用 headless,libinput（且不得设置 WLR_LIBINPUT_NO_DEVICES=1），
# 否则 wlroots/labwc 不会挂载 /dev/uinput 动态创建的虚拟键鼠设备。
export WLR_BACKENDS=headless,libinput
export XDG_SESSION_TYPE=wayland
export MOZ_ENABLE_WAYLAND=1
exec labwc -s "google-chrome-stable \
  --user-data-dir=\"\$HOME/.chrome-profiles/${NODE_PROFILE}\" \
  --window-size=1920,1080 \
  --window-position=0,0 \
  --no-first-run \
  --no-default-browser-check \
  --ozone-platform=wayland"
EOF
chmod +x "$HOME/.local/bin/start-clean-chrome.sh"
echo "完成：重新登录使 input 组生效后，运行 ~/.local/bin/start-clean-chrome.sh 即可启动纯净 Chrome。"
