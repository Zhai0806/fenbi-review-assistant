import { dispatch } from "../backend/api";

// 保持 axios 风格接口（get/post/put/delete 返回 {data}），页面无需改动
// 实际调用本地 TS 后端

interface ApiResponse {
  data: any;
}

function wrap(p: Promise<any>): Promise<ApiResponse> {
  return p.then(
    (data) => ({ data }),
    (e: any) => {
      throw { response: { data: { detail: e?.message || String(e) } }, name: e?.name, code: e?.code };
    },
  );
}

const api = {
  get(url: string, config?: any): Promise<ApiResponse> {
    return wrap(dispatch("GET", url, config?.params));
  },
  post(url: string, body?: any, _config?: any): Promise<ApiResponse> {
    return wrap(dispatch("POST", url, undefined, body));
  },
  put(url: string, body?: any): Promise<ApiResponse> {
    return wrap(dispatch("PUT", url, undefined, body));
  },
  delete(url: string): Promise<ApiResponse> {
    return wrap(dispatch("DELETE", url));
  },
};

export default api;
