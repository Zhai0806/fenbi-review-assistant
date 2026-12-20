import { useEffect, useState, useRef } from "react";
import { Input, Button, List, Space, message, Spin, Modal } from "antd";
import { PlusOutlined, DeleteOutlined } from "@ant-design/icons";
import { marked } from "marked";
import api from "../api/client";

export default function AIChat() {
  const [convs, setConvs] = useState<any[]>([]);
  const [activeId, setActiveId] = useState<string>("");
  const [messages, setMessages] = useState<any[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [newOpen, setNewOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    api.get("/chat/conversations").then(async (r) => {
      const cs = r.data;
      setConvs(cs);
      const active = cs.find((c: any) => c.active) || cs[0];
      if (active) {
        setActiveId(active.id);
        // Load messages for the active conversation
        const mr = await api.post(`/chat/conversations/${active.id}/activate`);
        setMessages(mr.data.messages || []);
      }
    });
  }, []);

  const send = async () => {
    if (!input.trim() || loading) return;
    setLoading(true);
    setMessages((m) => [...m, { role: "user", content: input }]);
    const q = input; setInput("");
    try {
      let cid = activeId;
      if (!cid) {
        // 首次使用还没有会话时自动创建一个，避免点击发送无反应
        await api.post("/chat/conversations", { name: "行测复盘" });
        const cr = await api.get("/chat/conversations");
        setConvs(cr.data);
        const a = (cr.data || []).find((c: any) => c.active) || cr.data?.[0];
        if (a) {
          cid = a.id;
          setActiveId(a.id);
        }
      }
      if (!cid) throw new Error("无法创建会话");
      const r = await api.post("/chat/send", { query: q });
      setMessages(r.data.messages || []);
      const list = await api.get("/chat/conversations");
      setConvs(list.data);
    } catch (e: any) {
      message.error(e?.response?.data?.detail || e?.message || "发送失败");
    }
    setLoading(false);
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  };

  const newConv = () => {
    setNewName("");
    setNewOpen(true);
  };

  const confirmNewConv = async () => {
    const name = newName.trim() || `新对话 ${new Date().toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })}`;
    try {
      await api.post("/chat/conversations", { name });
      const r = await api.get("/chat/conversations");
      setConvs(r.data);
      const active = r.data.find((c: any) => c.active);
      if (active) { setActiveId(active.id); setMessages([]); }
      setNewOpen(false);
    } catch (e: any) {
      message.error(e?.response?.data?.detail || "创建会话失败");
    }
  };

  const switchConv = async (cid: string) => {
    const r = await api.post(`/chat/conversations/${cid}/activate`);
    setActiveId(cid);
    setMessages(r.data.messages || []);
    const list = await api.get("/chat/conversations");
    setConvs(list.data);
  };

  const delConv = async (cid: string) => {
    await api.delete(`/chat/conversations/${cid}`);
    const r = await api.get("/chat/conversations");
    setConvs(r.data);
    if (activeId === cid) {
      const a = (r.data || []).find((c: any) => c.active) || r.data?.[0];
      if (a) {
        setActiveId(a.id);
        const mr = await api.post(`/chat/conversations/${a.id}/activate`);
        setMessages(mr.data.messages || []);
      } else {
        setActiveId("");
        setMessages([]);
      }
    }
  };

  return (
    <div className="stack-col chat-pane" style={{ display: "flex", height: "calc(100vh - 120px)" }}>
      <div className="chat-side" style={{ width: 220, borderRight: "1px solid #eee", padding: 8 }}>
        <Button icon={<PlusOutlined />} block onClick={newConv}>新对话</Button>
        <List dataSource={convs} style={{ marginTop: 8 }} size="small"
          renderItem={(c: any) => (
            <List.Item style={{ cursor: "pointer", background: c.id === activeId ? "#e6f4ff" : "transparent", padding: "4px 8px", borderRadius: 4 }}
              onClick={() => switchConv(c.id)}
              actions={[<DeleteOutlined key="del" onClick={(e) => { e.stopPropagation(); delConv(c.id); }} />]}>
              {c.name}
            </List.Item>
          )} />
      </div>
      <div style={{ flex: 1, display: "flex", flexDirection: "column", padding: "0 16px" }}>
        <div style={{ flex: 1, overflow: "auto", paddingBottom: 16 }}>
          {messages.map((m: any, i: number) => (
            <div key={i} style={{ display: "flex", justifyContent: m.role === "user" ? "flex-end" : "flex-start", margin: "8px 0" }}>
              <div style={{ maxWidth: "70%", padding: "8px 14px", borderRadius: 16,
                background: m.role === "user" ? "#2f6fed" : "#f0f2f6",
                color: m.role === "user" ? "#fff" : "#333",
                borderBottomRightRadius: m.role === "user" ? 4 : 16,
                borderBottomLeftRadius: m.role === "user" ? 16 : 4,
              }}>
                {m.role === "user" ? m.content : (
                  <div dangerouslySetInnerHTML={{ __html: marked.parse(m.content, { breaks: true }) as string }} />
                )}
              </div>
            </div>
          ))}
          {loading && <Spin />}
          <div ref={bottomRef} />
        </div>
        <div style={{ padding: "8px 0", borderTop: "1px solid #eee" }}>
          <Space.Compact style={{ width: "100%" }}>
            <Input.TextArea value={input} onChange={(e) => setInput(e.target.value)}
              onPressEnter={(e) => { if (!e.shiftKey) { e.preventDefault(); send(); } }}
              placeholder={loading ? "AI 正在思考..." : "输入问题...（Enter发送，Shift+Enter换行）"}
              autoSize={{ minRows: 1, maxRows: 6 }}
              disabled={loading}
              style={{ resize: 'none' }} />
            <Button type="primary" onClick={send} loading={loading} disabled={!input.trim()}>
              {loading ? "思考中" : "发送"}
            </Button>
          </Space.Compact>
        </div>
      </div>

      <Modal
        open={newOpen}
        title="新建对话"
        okText="创建"
        cancelText="取消"
        onOk={confirmNewConv}
        onCancel={() => setNewOpen(false)}
      >
        <Input
          placeholder="会话名称（不填则自动命名）"
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          onPressEnter={confirmNewConv}
          style={{ marginTop: 8 }}
        />
      </Modal>
    </div>
  );
}
