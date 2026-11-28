import { Check, Monitor, Moon, Palette, Sun } from "lucide-react";
import { useBrandTheme, usePreference } from "@/lib/local-preference";

const modes = [
  { value: "light", label: "浅色", icon: Sun },
  { value: "dark", label: "深色", icon: Moon },
  { value: "system", label: "跟随系统", icon: Monitor },
] as const;

const accentColors = [
  { value: "indigo", label: "品牌靛蓝" },
  { value: "blue", label: "钴蓝" },
  { value: "green", label: "薄荷青" },
  { value: "violet", label: "鸢尾紫" },
] as const;

export function ProfilePreferences() {
  const { theme, setTheme } = useBrandTheme();
  const [color, setColor] = usePreference("lc-studio-color", "indigo");
  const selectedColor = accentColors.find(item => item.value === color) ?? accentColors[0];
  return (
    <section className="profile-panel profile-preferences" aria-labelledby="profile-preferences-heading">
      <header className="profile-section-head">
        <h2 id="profile-preferences-heading"><span className="profile-icon"><Palette size={18} aria-hidden="true" /></span>外观偏好</h2>
      </header>
      <fieldset>
        <legend>显示模式</legend>
        <div className="profile-modes">
          {modes.map(({ value, label, icon: Icon }) =>
            <button type="button" key={value} aria-pressed={theme === value} onClick={() => setTheme(value)}>
              <Icon size={16} aria-hidden="true" />{label}
            </button>
          )}
        </div>
      </fieldset>
      <div className="profile-accent-row">
        <div><h3>主题色</h3><p>{selectedColor.label}</p></div>
        <div className="profile-colors" role="group" aria-label="主题色">
          {accentColors.map(item =>
            <button type="button" key={item.value} title={item.label} aria-label={item.label}
              aria-pressed={selectedColor.value === item.value} onClick={() => setColor(item.value)}>
              <span className={"profile-swatch ws-color " + item.value}>
                {selectedColor.value === item.value && <Check size={12} strokeWidth={3} aria-hidden="true" />}
              </span>
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
