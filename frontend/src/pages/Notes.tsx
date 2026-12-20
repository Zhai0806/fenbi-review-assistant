import { useEffect, useState } from "react";
import { Tabs, Input, Button, List, Card, Popconfirm, message, Space } from "antd";
import api from "../api/client";

export default function Notes() {
  const [notes, setNotes] = useState<any[]>([]);
  const [links, setLinks] = useState<any[]>([]);
  const [ntitle, setNtitle] = useState("");
  const [ncontent, setNcontent] = useState("");
  const [lname, setLname] = useState("");
  const [lurl, setLurl] = useState("");
  const [ldesc, setLdesc] = useState("");

  useEffect(() => {
    api.get("/notes").then((r) => setNotes(r.data));
    api.get("/links").then((r) => setLinks(r.data));
  }, []);

  const addNote = async () => {
    if (!ntitle.trim()) { message.warning("请先填写笔记标题"); return; }
    if (!ncontent.trim()) { message.warning("请先填写笔记内容"); return; }
    try {
      await api.post("/notes", { title: ntitle.trim(), content: ncontent.trim() });
      setNtitle(""); setNcontent("");
      const r = await api.get("/notes"); setNotes(r.data);
      message.success("已保存到笔记库");
    } catch (e: any) {
      message.error(e?.response?.data?.detail || "保存失败");
    }
  };

  const delNote = async (id: number) => {
    try {
      await api.delete(`/notes/${id}`);
      setNotes(notes.filter((n) => n.id !== id));
      message.success("已删除");
    } catch (e: any) {
      message.error(e?.response?.data?.detail || "删除失败");
    }
  };

  const addLink = async () => {
    if (!lname.trim() || !lurl.trim()) { message.warning("请填写名称和 URL"); return; }
    await api.post("/links", { name: lname.trim(), url: lurl.trim(), desc: ldesc.trim() });
    setLname(""); setLurl(""); setLdesc("");
    const r = await api.get("/links"); setLinks(r.data);
    message.success("已添加链接");
  };

  const delLink = async (i: number) => {
    await api.delete(`/links/${i}`);
    setLinks(links.filter((_, j) => j !== i));
  };

  return (
    <div>
      <div className="page-head"><div><h2>笔记库</h2><p>复盘笔记 · 视频笔记 · 常用链接</p></div></div>
      <Tabs items={[
        {
          key: "notes", label: "📝 笔记",
          children: <div>
            <Space direction="vertical" style={{ width: "100%" }}>
              <Input placeholder="标题" value={ntitle} onChange={(e) => setNtitle(e.target.value)} />
              <Input.TextArea rows={4} placeholder="内容" value={ncontent} onChange={(e) => setNcontent(e.target.value)} />
              <Button type="primary" onClick={addNote}>保存笔记</Button>
            </Space>
            <List dataSource={notes} style={{ marginTop: 16 }}
              renderItem={(n: any) => (
                <Card size="small" style={{ marginBottom: 8 }} title={n.title}
                  extra={<Popconfirm title="删除?" onConfirm={() => delNote(n.id)}><Button size="small" danger>删除</Button></Popconfirm>}>
                  <p style={{ whiteSpace: "pre-wrap", wordBreak: "break-word" }}>{n.content}</p>
                  <small style={{ color: "#999" }}>{n.updated_at || n.created_at}</small>
                </Card>
              )} />
          </div>
        },
        {
          key: "links", label: "🔗 链接",
          children: <div>
            <Space style={{ marginBottom: 8, flexWrap: "wrap" }}>
              <Input placeholder="名称" value={lname} onChange={(e) => setLname(e.target.value)} />
              <Input placeholder="URL" value={lurl} onChange={(e) => setLurl(e.target.value)} />
              <Input placeholder="备注" value={ldesc} onChange={(e) => setLdesc(e.target.value)} />
              <Button onClick={addLink}>添加</Button>
            </Space>
            <List dataSource={links}
              renderItem={(l: any, i: number) => (
                <List.Item actions={[<Button key="del" size="small" danger onClick={() => delLink(i)}>删除</Button>]}>
                  <a href={l.url} target="_blank" rel="noopener noreferrer">{l.name}</a>
                  {l.desc && <span style={{ color: "#999", marginLeft: 8 }}>{l.desc}</span>}
                </List.Item>
              )} />
          </div>
        },
      ]} />
    </div>
  );
}
