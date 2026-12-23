export function isGerman(text: string) {
  return /[äöüß]|\b(und|der|die|das|ist|nicht|mit|ich|sie|wir)\b/i.test(text);
}

export function voiceFor(text: string) {
  const voices = window.speechSynthesis.getVoices();
  const german = isGerman(text);
  const names = german ? ["Anna"] : ["Samantha", "Daniel", "Karen"];
  return names.map((name) => voices.find((voice) => voice.name === name)).find(Boolean) ?? voices.find((voice) => voice.lang.startsWith(german ? "de" : "en")) ?? null;
}
