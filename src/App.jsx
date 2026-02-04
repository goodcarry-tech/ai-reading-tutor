import React, { useState, useRef, useEffect, useCallback } from 'react';
import * as mammoth from 'mammoth';

// ========== 視角配置 ==========
const PERSONA_PROMPTS = {
  expert: {
    name: '行業專家',
    icon: '🎓',
    prompt: '用專業但易懂的方式解讀，語氣如「從專業角度來看...」「這裡有個關鍵概念...」'
  },
  teacher: {
    name: '導師',
    icon: '👨‍🏫',
    prompt: '循循善誘的教學風格，語氣如「讓我們一步步來看...」「簡單來說...」「這就像...」'
  },
  anchor: {
    name: '新聞主播',
    icon: '📺',
    prompt: '客觀中立的事實陳述，語氣如「根據資料顯示...」「值得關注的是...」'
  },
  comedian: {
    name: '冷面笑匠',
    icon: '🎭',
    prompt: '幽默諷刺但不失深度，語氣如「說白了就是...」「有趣的是...」'
  }
};

// ========== PDF 解析工具 ==========
const loadPdfJs = () => {
  return new Promise((resolve, reject) => {
    if (window.pdfjsLib) {
      resolve(window.pdfjsLib);
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js';
    script.onload = () => {
      window.pdfjsLib.GlobalWorkerOptions.workerSrc = 
        'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
      resolve(window.pdfjsLib);
    };
    script.onerror = () => reject(new Error('無法載入 PDF.js'));
    document.head.appendChild(script);
  });
};

// ========== 檔案解析器 ==========
const FileParser = {
  // 解析 TXT / MD
  async parseText(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = (e) => resolve(e.target.result);
      reader.onerror = () => reject(new Error('無法讀取文字檔案'));
      reader.readAsText(file);
    });
  },

  // 解析 DOCX
  async parseDocx(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = async (e) => {
        try {
          const arrayBuffer = e.target.result;
          const result = await mammoth.extractRawText({ arrayBuffer });
          resolve(result.value);
        } catch (err) {
          reject(new Error('DOCX 解析失敗：' + err.message));
        }
      };
      reader.onerror = () => reject(new Error('無法讀取 DOCX 檔案'));
      reader.readAsArrayBuffer(file);
    });
  },

  // 解析 PDF
  async parsePdf(file) {
    const pdfjsLib = await loadPdfJs();
    
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = async (e) => {
        try {
          const typedArray = new Uint8Array(e.target.result);
          const pdf = await pdfjsLib.getDocument(typedArray).promise;
          
          let fullText = '';
          for (let i = 1; i <= pdf.numPages; i++) {
            const page = await pdf.getPage(i);
            const textContent = await page.getTextContent();
            const pageText = textContent.items.map(item => item.str).join(' ');
            fullText += `[第 ${i} 頁]\n${pageText}\n\n`;
          }
          resolve(fullText);
        } catch (err) {
          reject(new Error('PDF 解析失敗：' + err.message));
        }
      };
      reader.onerror = () => reject(new Error('無法讀取 PDF 檔案'));
      reader.readAsArrayBuffer(file);
    });
  },

  // 根據副檔名選擇解析器
  async parse(file) {
    const ext = file.name.split('.').pop().toLowerCase();
    switch (ext) {
      case 'pdf':
        return this.parsePdf(file);
      case 'docx':
        return this.parseDocx(file);
      case 'doc':
        throw new Error('不支援 .doc 格式，請轉存為 .docx');
      case 'txt':
      case 'md':
      default:
        return this.parseText(file);
    }
  }
};

// ========== 主應用 ==========
export default function AIReadingTutor() {
  // 狀態
  const [file, setFile] = useState(null);
  const [fileContent, setFileContent] = useState('');
  const [segments, setSegments] = useState([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [isParsing, setIsParsing] = useState(false);
  const [persona, setPersona] = useState('expert');
  const [notes, setNotes] = useState([]);
  const [error, setError] = useState('');
  const [voices, setVoices] = useState([]);
  const [selectedVoice, setSelectedVoice] = useState(null);
  const [speechRate, setSpeechRate] = useState(1);
  const [apiKey, setApiKey] = useState(() => localStorage.getItem('claude_api_key') || '');
  const [showApiKey, setShowApiKey] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  
  const fileInputRef = useRef(null);
  const isPlayingRef = useRef(false);

  useEffect(() => { isPlayingRef.current = isPlaying; }, [isPlaying]);

  // 載入語音
  useEffect(() => {
    const loadVoices = () => {
      const all = speechSynthesis.getVoices();
      const zh = all.filter(v => v.lang.includes('zh') || v.lang.includes('cmn'));
      setVoices(zh.length > 0 ? zh : all.slice(0, 10));
      if (zh.length > 0 && !selectedVoice) setSelectedVoice(zh[0]);
    };
    loadVoices();
    speechSynthesis.onvoiceschanged = loadVoices;
  }, []);

  // 取得檔案圖示
  const getFileIcon = (name) => {
    const ext = name?.split('.').pop().toLowerCase();
    switch (ext) {
      case 'pdf': return '📕';
      case 'docx': return '📘';
      case 'doc': return '📘';
      case 'md': return '📝';
      default: return '📄';
    }
  };

  // 檔案上傳
  const handleFileUpload = async (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    
    const validTypes = ['txt', 'md', 'pdf', 'docx'];
    const ext = f.name.split('.').pop().toLowerCase();
    if (!validTypes.includes(ext)) {
      setError('不支援的格式，請上傳 PDF、DOCX、TXT 或 MD 檔案');
      return;
    }
    
    setFile(f);
    setError('');
    setSegments([]);
    setNotes([]);
    setCurrentIndex(0);
    setIsParsing(true);
    
    try {
      const text = await FileParser.parse(f);
      setFileContent(text);
      setError('');
    } catch (err) {
      setError(err.message);
      setFileContent('');
    } finally {
      setIsParsing(false);
    }
  };

  // 拖放上傳
  const handleDrop = (e) => {
    e.preventDefault();
    const f = e.dataTransfer.files[0];
    if (f) handleFileUpload({ target: { files: [f] } });
  };

  // 儲存 API Key
  const saveApiKey = () => {
    if (apiKey) {
      localStorage.setItem('claude_api_key', apiKey);
      setError('');
      setShowSettings(false);
    }
  };

  // 清除 API Key
  const clearApiKey = () => {
    setApiKey('');
    localStorage.removeItem('claude_api_key');
  };

  // 處理內容
  const processContent = async () => {
    if (!fileContent) { setError('請先上傳檔案'); return; }
    if (!apiKey) { 
      setError('請先輸入 API Key'); 
      setShowSettings(true);
      return; 
    }
    if (!apiKey.startsWith('sk-ant-api03-')) { 
      setError('API Key 格式不正確，應以 sk-ant-api03- 開頭。如果你的 Key 是 sk-ant-admin- 開頭，那是管理員 Key，請重新建立一個 API Key。'); 
      setShowSettings(true);
      return; 
    }
    if (apiKey.length < 50) {
      setError('API Key 長度不正確，請確認複製完整');
      setShowSettings(true);
      return;
    }
    
    setIsLoading(true);
    setError('');
    
    try {
      const response = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 
          'Content-Type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
          'anthropic-dangerous-direct-browser-access': 'true'
        },
        body: JSON.stringify({
          model: 'claude-sonnet-4-20250514',
          max_tokens: 4000,
          system: `你是 AI 智能導讀導師，用「${PERSONA_PROMPTS[persona].name}」的風格解讀內容。
${PERSONA_PROMPTS[persona].prompt}

【輸出規則 - 必須嚴格遵守】
1. 只輸出 JSON 陣列，格式：[{"index":1,"type":"content","text":"內容"},{"index":2,"type":"content","text":"內容"}]
2. 禁止輸出任何其他文字、markdown 標記、解釋
3. 直接以 [ 開頭，以 ] 結尾
4. 每段 text 不超過 250 字，用口語化方式解說
5. 對專有名詞要補充解釋
6. 艱澀內容要加上「換句話說...」的解釋`,
          messages: [{
            role: 'user',
            content: `將以下內容轉為口語化導讀，直接輸出 JSON 陣列：

${fileContent.slice(0, 6000)}`
          }]
        })
      });
      
      if (!response.ok) {
        const err = await response.json().catch(() => ({}));
        const status = response.status;
        const errMsg = err.error?.message || '';
        
        if (status === 401) {
          throw new Error('API Key 無效，請確認 Key 以 sk-ant-api03- 開頭');
        } else if (status === 403) {
          throw new Error('API 存取被拒絕，請確認帳號已完成設定');
        } else if (status === 400 && errMsg.includes('credit')) {
          throw new Error('帳號沒有足夠的 Credits，請到 console.anthropic.com 購買');
        } else if (status === 429) {
          throw new Error('請求過於頻繁，請稍後再試');
        } else if (status === 500 || status === 502 || status === 503) {
          throw new Error('Anthropic 伺服器暫時有問題，請稍後再試');
        } else if (errMsg.includes('billing') || errMsg.includes('credit')) {
          throw new Error('請先到 console.anthropic.com 設定付款方式並購買 Credits');
        }
        throw new Error(errMsg || `API 錯誤 (${status})，請確認 API Key 正確且帳號有足夠 Credits`);
      }
      
      const data = await response.json();
      const text = data.content?.[0]?.text || '';
      
      // 多重解析嘗試
      let parsed = null;
      
      // 方法1: 直接解析
      try {
        const trimmed = text.trim();
        if (trimmed.startsWith('[')) parsed = JSON.parse(trimmed);
      } catch (e) {}
      
      // 方法2: 移除 markdown
      if (!parsed) {
        try {
          const clean = text.replace(/```json\s*/gi, '').replace(/```\s*/g, '').trim();
          if (clean.startsWith('[')) parsed = JSON.parse(clean);
        } catch (e) {}
      }
      
      // 方法3: 正則提取
      if (!parsed) {
        try {
          const match = text.match(/\[\s*\{[\s\S]*\}\s*\]/);
          if (match) parsed = JSON.parse(match[0]);
        } catch (e) {}
      }
      
      // 方法4: 手動分段
      if (!parsed) {
        const paras = text.split(/\n\n+/).filter(p => p.trim().length > 30);
        if (paras.length > 0) {
          parsed = paras.slice(0, 15).map((p, i) => ({
            index: i + 1, type: 'content', text: p.replace(/```/g, '').trim().slice(0, 300)
          }));
        }
      }
      
      if (parsed && Array.isArray(parsed) && parsed.length > 0) {
        setSegments(parsed);
        setCurrentIndex(0);
      } else {
        throw new Error('無法解析 AI 回應，請重試');
      }
    } catch (err) {
      setError(err.message);
      if (err.message.includes('API Key')) setShowSettings(true);
    } finally {
      setIsLoading(false);
    }
  };

  // TTS 播放
  const speak = useCallback((text, index) => {
    speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = 'zh-TW';
    utterance.rate = speechRate;
    if (selectedVoice) utterance.voice = selectedVoice;
    
    utterance.onend = () => {
      if (index < segments.length - 1 && isPlayingRef.current) {
        setCurrentIndex(index + 1);
        setTimeout(() => speak(segments[index + 1].text, index + 1), 400);
      } else {
        setIsPlaying(false);
      }
    };
    
    speechSynthesis.speak(utterance);
  }, [speechRate, selectedVoice, segments]);

  const togglePlay = () => {
    if (segments.length === 0) return;
    if (isPlaying) {
      speechSynthesis.cancel();
      setIsPlaying(false);
    } else {
      setIsPlaying(true);
      speak(segments[currentIndex].text, currentIndex);
    }
  };

  const jumpToIndex = (idx) => {
    speechSynthesis.cancel();
    setCurrentIndex(idx);
    if (isPlaying) setTimeout(() => speak(segments[idx].text, idx), 100);
  };

  // 標記重點
  const markNote = () => {
    if (segments.length === 0) return;
    const seg = segments[currentIndex];
    const words = seg.text.match(/[\u4e00-\u9fa5]{2,6}/g) || [];
    const freq = {};
    words.forEach(w => freq[w] = (freq[w] || 0) + 1);
    const keywords = Object.entries(freq).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([w]) => w);
    setNotes(prev => [...prev, { index: currentIndex, keywords, time: new Date().toLocaleTimeString() }]);
  };

  // 匯出內容
  const exportAll = () => {
    let content = `AI 智能導讀 - ${file?.name || '導讀內容'}\n`;
    content += `生成時間：${new Date().toLocaleString()}\n`;
    content += `視角：${PERSONA_PROMPTS[persona].name}\n`;
    content += '='.repeat(50) + '\n\n';
    
    segments.forEach(s => {
      content += `【第 ${s.index} 段】\n${s.text}\n\n`;
    });
    
    if (notes.length > 0) {
      content += '='.repeat(50) + '\n';
      content += '📌 重點筆記\n\n';
      notes.forEach(n => {
        content += `段落 #${n.index + 1}：${n.keywords.join('、')}\n`;
      });
    }
    
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `導讀_${file?.name || 'export'}_${new Date().toLocaleDateString()}.txt`;
    a.click();
  };

  return (
    <div style={styles.container}>
      <div style={styles.bgGlow1} />
      <div style={styles.bgGlow2} />
      
      {/* 標題 */}
      <header style={styles.header}>
        <h1 style={styles.title}>📖 AI 智能導讀導師</h1>
        <p style={styles.subtitle}>將文獻轉化為口語化解說</p>
        <div style={styles.badges}>
          <span style={styles.badge}>📕 PDF</span>
          <span style={styles.badge}>📘 DOCX</span>
          <span style={styles.badge}>📄 TXT</span>
          <span style={styles.badge}>📝 MD</span>
        </div>
      </header>

      <main style={styles.main}>
        {/* 左側面板 */}
        <section style={styles.leftPanel}>
          {/* API Key 設定 */}
          <div style={styles.card}>
            <div style={styles.cardHeader} onClick={() => setShowSettings(!showSettings)}>
              <h3 style={styles.cardTitle}>
                🔑 API 設定
                {apiKey && apiKey.startsWith('sk-ant-') && <span style={styles.validBadge}>✓ 已設定</span>}
              </h3>
              <span style={styles.toggle}>{showSettings ? '▲' : '▼'}</span>
            </div>
            
            {showSettings && (
              <div style={styles.apiSection}>
                <p style={styles.apiHint}>
                  請輸入你的 Claude API Key
                  <br />
                  <a href="https://console.anthropic.com" target="_blank" rel="noopener noreferrer" style={styles.link}>
                    👉 前往 Anthropic Console 取得
                  </a>
                </p>
                <div style={styles.apiRow}>
                  <input
                    type={showApiKey ? 'text' : 'password'}
                    value={apiKey}
                    onChange={(e) => setApiKey(e.target.value)}
                    placeholder="sk-ant-api03-..."
                    style={styles.input}
                  />
                  <button style={styles.iconBtn} onClick={() => setShowApiKey(!showApiKey)}>
                    {showApiKey ? '🙈' : '👁️'}
                  </button>
                </div>
                <div style={styles.apiActions}>
                  <button style={styles.saveBtn} onClick={saveApiKey}>💾 儲存</button>
                  <button style={styles.clearBtn} onClick={clearApiKey}>🗑️ 清除</button>
                </div>
                <p style={styles.securityNote}>
                  🔒 API Key 只存在你的瀏覽器中，不會上傳到任何伺服器
                </p>
              </div>
            )}
          </div>

          {/* 檔案上傳 */}
          <div style={styles.card}>
            <h3 style={styles.cardTitle}>📁 上傳文件</h3>
            <div 
              style={styles.uploadZone} 
              onClick={() => fileInputRef.current?.click()}
              onDrop={handleDrop}
              onDragOver={(e) => e.preventDefault()}
            >
              <input 
                ref={fileInputRef} 
                type="file" 
                accept=".txt,.md,.pdf,.docx" 
                onChange={handleFileUpload} 
                style={{ display: 'none' }} 
              />
              {isParsing ? (
                <div style={styles.parsing}>
                  <span style={styles.spinner}>⏳</span>
                  <span>正在解析檔案...</span>
                </div>
              ) : file ? (
                <div style={styles.fileInfo}>
                  <span style={styles.fileIcon}>{getFileIcon(file.name)}</span>
                  <div style={styles.fileDetails}>
                    <span style={styles.fileName}>{file.name}</span>
                    <span style={styles.fileMeta}>
                      {(file.size / 1024).toFixed(1)} KB · {fileContent.length.toLocaleString()} 字
                    </span>
                  </div>
                </div>
              ) : (
                <div style={styles.uploadPlaceholder}>
                  <span style={styles.uploadIcon}>📤</span>
                  <span>點擊或拖放檔案</span>
                  <span style={styles.uploadHint}>支援 PDF、DOCX、TXT、MD</span>
                </div>
              )}
            </div>
          </div>

          {/* 視角選擇 */}
          <div style={styles.card}>
            <h3 style={styles.cardTitle}>🎭 選擇視角</h3>
            <div style={styles.personaGrid}>
              {Object.entries(PERSONA_PROMPTS).map(([key, { name, icon }]) => (
                <button
                  key={key}
                  style={{ ...styles.personaBtn, ...(persona === key ? styles.personaActive : {}) }}
                  onClick={() => setPersona(key)}
                >
                  <span style={styles.personaIcon}>{icon}</span>
                  <span>{name}</span>
                </button>
              ))}
            </div>
          </div>

          {/* 語音設定 */}
          <div style={styles.card}>
            <h3 style={styles.cardTitle}>🔊 語音設定</h3>
            <div style={styles.voiceSettings}>
              <label style={styles.label}>
                <span>語音</span>
                <select
                  value={selectedVoice?.name || ''}
                  onChange={(e) => setSelectedVoice(voices.find(v => v.name === e.target.value))}
                  style={styles.select}
                >
                  {voices.map(v => (
                    <option key={v.name} value={v.name}>{v.name.slice(0, 25)}</option>
                  ))}
                </select>
              </label>
              <label style={styles.label}>
                <span>語速 {speechRate.toFixed(1)}x</span>
                <input
                  type="range" min="0.5" max="2" step="0.1"
                  value={speechRate}
                  onChange={(e) => setSpeechRate(parseFloat(e.target.value))}
                  style={styles.slider}
                />
              </label>
            </div>
          </div>

          {/* 開始按鈕 */}
          <button
            style={{ ...styles.processBtn, opacity: (isLoading || !fileContent) ? 0.6 : 1 }}
            onClick={processContent}
            disabled={isLoading || !fileContent}
          >
            {isLoading ? (
              <><span style={styles.spinnerSmall}>⏳</span> AI 轉譯中...</>
            ) : (
              <>✨ 開始智能導讀</>
            )}
          </button>

          {error && <div style={styles.error}>⚠️ {error}</div>}
        </section>

        {/* 右側面板 */}
        <section style={styles.rightPanel}>
          {/* 播放器 */}
          <div style={styles.playerCard}>
            <div style={styles.playerInfo}>
              <span style={styles.personaLabel}>
                {PERSONA_PROMPTS[persona].icon} {PERSONA_PROMPTS[persona].name}
              </span>
              <span style={styles.indexLabel}>
                {segments.length > 0 ? `第 ${currentIndex + 1} / ${segments.length} 段` : '等待處理...'}
              </span>
            </div>
            
            <div style={styles.progressBar}>
              <div style={{ 
                ...styles.progressFill, 
                width: `${segments.length ? ((currentIndex + 1) / segments.length) * 100 : 0}%` 
              }} />
            </div>
            
            <div style={styles.controls}>
              <button 
                style={{ ...styles.ctrlBtn, opacity: currentIndex === 0 ? 0.4 : 1 }} 
                onClick={() => jumpToIndex(Math.max(0, currentIndex - 1))}
              >⏮️</button>
              <button 
                style={{ ...styles.playBtn, opacity: segments.length === 0 ? 0.5 : 1 }} 
                onClick={togglePlay}
              >
                {isPlaying ? '⏸️' : '▶️'}
              </button>
              <button 
                style={{ ...styles.ctrlBtn, opacity: currentIndex >= segments.length - 1 ? 0.4 : 1 }} 
                onClick={() => jumpToIndex(Math.min(segments.length - 1, currentIndex + 1))}
              >⏭️</button>
              <button 
                style={{ ...styles.noteBtn, opacity: segments.length === 0 ? 0.5 : 1 }} 
                onClick={markNote}
              >📌 標記</button>
              {segments.length > 0 && (
                <button style={styles.exportBtn} onClick={exportAll}>📥 匯出</button>
              )}
            </div>
          </div>

          {/* 當前內容 */}
          <div style={styles.contentCard}>
            <h3 style={styles.cardTitle}>📝 當前內容</h3>
            <div style={styles.contentBox}>
              {segments.length > 0 ? (
                <p style={styles.contentText}>{segments[currentIndex]?.text}</p>
              ) : (
                <div style={styles.placeholder}>
                  <span style={styles.placeholderIcon}>🎧</span>
                  <p>上傳文件並點擊「開始智能導讀」</p>
                  <p style={styles.placeholderSub}>支援 PDF、Word、純文字檔案</p>
                </div>
              )}
            </div>
          </div>

          {/* 段落導航 */}
          {segments.length > 0 && (
            <div style={styles.card}>
              <h3 style={styles.cardTitle}>📋 段落導航</h3>
              <div style={styles.segmentList}>
                {segments.map((seg, idx) => (
                  <div
                    key={idx}
                    style={{ ...styles.segmentItem, ...(idx === currentIndex ? styles.segmentActive : {}) }}
                    onClick={() => jumpToIndex(idx)}
                  >
                    <span style={styles.segIdx}>#{seg.index}</span>
                    <span style={styles.segText}>{seg.text.slice(0, 40)}...</span>
                    {idx === currentIndex && isPlaying && <span>🔊</span>}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 重點筆記 */}
          {notes.length > 0 && (
            <div style={styles.notesCard}>
              <h3 style={styles.cardTitle}>📌 重點筆記 ({notes.length})</h3>
              <div style={styles.notesList}>
                {notes.map((n, i) => (
                  <div key={i} style={styles.noteItem} onClick={() => jumpToIndex(n.index)}>
                    <div style={styles.noteHeader}>
                      <span style={styles.noteIdx}>段落 #{n.index + 1}</span>
                      <span style={styles.noteTime}>{n.time}</span>
                    </div>
                    <div style={styles.keywords}>
                      {n.keywords.map((k, j) => <span key={j} style={styles.keyword}>{k}</span>)}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      </main>

      {/* 頁尾 */}
      <footer style={styles.footer}>
        <p>💡 API Key 只存在你的瀏覽器中，完全安全 · 支援 PDF / DOCX / TXT / MD</p>
      </footer>
    </div>
  );
}

// ========== 樣式 ==========
const styles = {
  container: {
    minHeight: '100vh',
    background: 'linear-gradient(135deg, #0f0f1a 0%, #1a1a2e 50%, #16213e 100%)',
    color: '#e8e8e8',
    fontFamily: '"Noto Sans TC", "PingFang TC", system-ui, sans-serif',
    position: 'relative',
    overflow: 'hidden',
  },
  bgGlow1: {
    position: 'absolute', top: '5%', right: '10%', width: 350, height: 350,
    background: 'radial-gradient(circle, rgba(78,205,196,0.12) 0%, transparent 70%)',
    borderRadius: '50%', filter: 'blur(60px)', pointerEvents: 'none',
  },
  bgGlow2: {
    position: 'absolute', bottom: '15%', left: '5%', width: 280, height: 280,
    background: 'radial-gradient(circle, rgba(255,107,107,0.1) 0%, transparent 70%)',
    borderRadius: '50%', filter: 'blur(60px)', pointerEvents: 'none',
  },
  header: {
    textAlign: 'center', padding: '32px 20px 24px', position: 'relative', zIndex: 1,
  },
  title: {
    fontSize: 36, fontWeight: 800, margin: 0,
    background: 'linear-gradient(135deg, #fff 0%, #4ecdc4 50%, #ff6b6b 100%)',
    WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent',
  },
  subtitle: { fontSize: 15, color: '#888', marginTop: 8 },
  badges: { display: 'flex', justifyContent: 'center', gap: 10, marginTop: 16, flexWrap: 'wrap' },
  badge: {
    padding: '5px 12px', background: 'rgba(255,255,255,0.08)', borderRadius: 16,
    fontSize: 12, color: '#aaa', border: '1px solid rgba(255,255,255,0.1)',
  },
  main: {
    display: 'flex', gap: 24, padding: '16px 32px 32px',
    maxWidth: 1300, margin: '0 auto', position: 'relative', zIndex: 1,
  },
  leftPanel: { width: 360, display: 'flex', flexDirection: 'column', gap: 16, flexShrink: 0 },
  rightPanel: { flex: 1, display: 'flex', flexDirection: 'column', gap: 16, minWidth: 0 },
  card: {
    background: 'rgba(255,255,255,0.05)', backdropFilter: 'blur(12px)',
    borderRadius: 16, padding: 18, border: '1px solid rgba(255,255,255,0.08)',
  },
  cardHeader: {
    display: 'flex', justifyContent: 'space-between', alignItems: 'center', cursor: 'pointer',
  },
  cardTitle: { fontSize: 14, fontWeight: 600, color: '#fff', margin: 0, display: 'flex', alignItems: 'center', gap: 8 },
  toggle: { color: '#666', fontSize: 12 },
  validBadge: {
    fontSize: 11, background: 'rgba(78,205,196,0.2)', color: '#4ecdc4',
    padding: '2px 8px', borderRadius: 8, marginLeft: 8,
  },
  apiSection: { marginTop: 16 },
  apiHint: { fontSize: 13, color: '#888', marginBottom: 12, lineHeight: 1.6 },
  link: { color: '#4ecdc4', textDecoration: 'none' },
  apiRow: { display: 'flex', gap: 8, marginBottom: 10 },
  input: {
    flex: 1, padding: '10px 12px', borderRadius: 8,
    border: '1px solid rgba(255,255,255,0.15)', background: 'rgba(0,0,0,0.3)',
    color: '#fff', fontSize: 13, fontFamily: 'monospace',
  },
  iconBtn: {
    padding: '10px 14px', borderRadius: 8, border: 'none',
    background: 'rgba(255,255,255,0.1)', cursor: 'pointer', fontSize: 16,
  },
  apiActions: { display: 'flex', gap: 10, marginBottom: 10 },
  saveBtn: {
    flex: 1, padding: 10, borderRadius: 8, border: 'none',
    background: 'rgba(78,205,196,0.2)', color: '#4ecdc4', cursor: 'pointer', fontWeight: 600,
  },
  clearBtn: {
    padding: '10px 16px', borderRadius: 8, border: 'none',
    background: 'rgba(255,107,107,0.15)', color: '#ff6b6b', cursor: 'pointer',
  },
  securityNote: { fontSize: 11, color: '#666', fontStyle: 'italic' },
  uploadZone: {
    border: '2px dashed rgba(78,205,196,0.4)', borderRadius: 12, padding: 24,
    textAlign: 'center', cursor: 'pointer', background: 'rgba(78,205,196,0.03)',
    marginTop: 14, transition: 'all 0.2s',
  },
  parsing: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10, color: '#4ecdc4' },
  spinner: { fontSize: 28, animation: 'spin 1s linear infinite' },
  spinnerSmall: { animation: 'spin 1s linear infinite' },
  fileInfo: { display: 'flex', alignItems: 'center', gap: 12 },
  fileIcon: { fontSize: 32 },
  fileDetails: { display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 4 },
  fileName: { color: '#4ecdc4', fontWeight: 600, fontSize: 14 },
  fileMeta: { color: '#777', fontSize: 12 },
  uploadPlaceholder: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8, color: '#777' },
  uploadIcon: { fontSize: 32 },
  uploadHint: { fontSize: 12, color: '#666' },
  personaGrid: { display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 10, marginTop: 14 },
  personaBtn: {
    display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 5,
    padding: '12px 8px', background: 'rgba(255,255,255,0.04)',
    border: '1px solid rgba(255,255,255,0.08)', borderRadius: 10,
    color: '#aaa', cursor: 'pointer', fontSize: 12, transition: 'all 0.2s',
  },
  personaActive: {
    background: 'linear-gradient(135deg, rgba(78,205,196,0.25), rgba(255,107,107,0.15))',
    borderColor: '#4ecdc4', color: '#fff',
  },
  personaIcon: { fontSize: 24 },
  voiceSettings: { display: 'flex', flexDirection: 'column', gap: 12, marginTop: 14 },
  label: { display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, color: '#999' },
  select: {
    padding: '8px 10px', borderRadius: 8, border: '1px solid rgba(255,255,255,0.15)',
    background: 'rgba(0,0,0,0.3)', color: '#fff', fontSize: 12,
  },
  slider: { width: '100%', accentColor: '#4ecdc4' },
  processBtn: {
    width: '100%', padding: 16, fontSize: 16, fontWeight: 700,
    background: 'linear-gradient(135deg, #4ecdc4 0%, #44a08d 100%)',
    border: 'none', borderRadius: 12, color: '#fff', cursor: 'pointer',
    boxShadow: '0 4px 20px rgba(78,205,196,0.35)', display: 'flex',
    alignItems: 'center', justifyContent: 'center', gap: 8,
  },
  error: {
    padding: 12, background: 'rgba(255,107,107,0.15)', borderRadius: 10,
    color: '#ff6b6b', fontSize: 13, border: '1px solid rgba(255,107,107,0.3)',
  },
  playerCard: {
    background: 'linear-gradient(135deg, rgba(78,205,196,0.12), rgba(255,107,107,0.08))',
    borderRadius: 20, padding: 24, border: '1px solid rgba(255,255,255,0.12)',
  },
  playerInfo: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 },
  personaLabel: { fontSize: 17, fontWeight: 700, color: '#4ecdc4' },
  indexLabel: {
    fontSize: 13, color: '#888', background: 'rgba(0,0,0,0.2)',
    padding: '5px 12px', borderRadius: 12,
  },
  progressBar: {
    height: 6, background: 'rgba(255,255,255,0.1)', borderRadius: 3,
    marginBottom: 20, overflow: 'hidden',
  },
  progressFill: {
    height: '100%', background: 'linear-gradient(90deg, #4ecdc4, #ff6b6b)',
    borderRadius: 3, transition: 'width 0.3s',
  },
  controls: { display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 14, flexWrap: 'wrap' },
  ctrlBtn: {
    width: 48, height: 48, borderRadius: '50%', border: 'none',
    background: 'rgba(255,255,255,0.1)', fontSize: 20, cursor: 'pointer',
  },
  playBtn: {
    width: 64, height: 64, borderRadius: '50%', border: 'none',
    background: 'linear-gradient(135deg, #4ecdc4, #44a08d)',
    fontSize: 28, cursor: 'pointer', boxShadow: '0 4px 20px rgba(78,205,196,0.4)',
  },
  noteBtn: {
    padding: '12px 18px', borderRadius: 20, border: 'none',
    background: 'rgba(255,107,107,0.2)', color: '#ff6b6b',
    fontSize: 13, fontWeight: 600, cursor: 'pointer',
  },
  exportBtn: {
    padding: '12px 18px', borderRadius: 20, border: 'none',
    background: 'rgba(255,255,255,0.1)', color: '#fff',
    fontSize: 13, fontWeight: 600, cursor: 'pointer',
  },
  contentCard: {
    background: 'rgba(255,255,255,0.05)', borderRadius: 16, padding: 20,
    border: '1px solid rgba(255,255,255,0.08)', flex: 1, minHeight: 160,
  },
  contentBox: {
    background: 'rgba(0,0,0,0.2)', borderRadius: 12, padding: 18, minHeight: 100, marginTop: 14,
  },
  contentText: { fontSize: 16, lineHeight: 1.9, color: '#e8e8e8', margin: 0 },
  placeholder: { color: '#555', textAlign: 'center', padding: 16 },
  placeholderIcon: { fontSize: 40, display: 'block', marginBottom: 12, opacity: 0.5 },
  placeholderSub: { fontSize: 12, color: '#444', marginTop: 6 },
  segmentList: {
    maxHeight: 160, overflowY: 'auto', display: 'flex',
    flexDirection: 'column', gap: 6, marginTop: 14, paddingRight: 6,
  },
  segmentItem: {
    display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px',
    background: 'rgba(255,255,255,0.03)', borderRadius: 8, cursor: 'pointer',
  },
  segmentActive: { background: 'rgba(78,205,196,0.15)', borderLeft: '3px solid #4ecdc4' },
  segIdx: { fontSize: 11, color: '#4ecdc4', fontWeight: 700, minWidth: 28 },
  segText: { fontSize: 12, color: '#888', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1 },
  notesCard: {
    background: 'rgba(255,107,107,0.1)', borderRadius: 16, padding: 18,
    border: '1px solid rgba(255,107,107,0.2)',
  },
  notesList: { display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 140, overflowY: 'auto', marginTop: 14 },
  noteItem: { padding: 10, background: 'rgba(0,0,0,0.2)', borderRadius: 8, cursor: 'pointer' },
  noteHeader: { display: 'flex', justifyContent: 'space-between', marginBottom: 6 },
  noteIdx: { fontSize: 11, color: '#ff6b6b', fontWeight: 700 },
  noteTime: { fontSize: 10, color: '#666' },
  keywords: { display: 'flex', gap: 6, flexWrap: 'wrap' },
  keyword: { padding: '3px 10px', background: 'rgba(78,205,196,0.2)', borderRadius: 10, fontSize: 11, color: '#4ecdc4' },
  footer: { textAlign: 'center', padding: 20, color: '#555', fontSize: 12, position: 'relative', zIndex: 1 },
};

// 全局樣式
if (typeof document !== 'undefined') {
  const style = document.createElement('style');
  style.textContent = `
    @keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
    ::-webkit-scrollbar { width: 5px; }
    ::-webkit-scrollbar-track { background: rgba(255,255,255,0.05); border-radius: 3px; }
    ::-webkit-scrollbar-thumb { background: rgba(78,205,196,0.3); border-radius: 3px; }
    @media (max-width: 900px) {
      main { flex-direction: column !important; padding: 16px !important; }
      section { width: 100% !important; }
    }
  `;
  document.head.appendChild(style);
}
