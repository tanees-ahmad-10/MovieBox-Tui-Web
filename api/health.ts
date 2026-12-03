export default function handler(_req:any,res:any){res.status(200).json({ok:true,app:'moviebox-tui-web',version:'0.1.0',engine:process.env.MOVIEBOX_ENGINE_URL?'configured':'not_configured'});}
